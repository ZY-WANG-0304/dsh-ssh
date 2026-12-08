window.__ModuleLoader__.load({
id: '@looooong/dsh-ssh',
factory: (require) => {
var module = { exports: {} }
var exports = module.exports
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
const React = require('react')
const h = React.createElement
const { useState, useEffect, useMemo, useRef, useCallback } = React
const name = '@looooong/dsh-ssh'
const NS = '@looooong/dsh-ssh'
const TERMINAL_VENDOR_CHUNK = './client.xterm.js'
const TERMINAL_VENDOR_CHUNK_FILE = 'client.xterm.js'
const TERMINAL_VENDOR_GLOBAL = '__dshSshTerminalVendor'
const TERMINAL_VENDOR_SCRIPT_MARK = 'data-dsh-ssh-terminal-vendor-chunk'
const TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS = 20000
let terminalVendorCache = null
let terminalVendorLoading = null
const terminalVendorScriptPending = new Set()
const terminalVendorWaiters = new Set()
function terminalVendorModule(value) {
return typeof value === 'function' ? value() : value
}
function terminalVendorShape(xtermModule, fitModule) {
const xterm = terminalVendorModule(xtermModule)
const fit = terminalVendorModule(fitModule)
if (!xterm || typeof xterm.Terminal !== 'function') {
throw new Error('terminal engine chunk exported no xterm Terminal')
}
if (!fit || typeof fit.FitAddon !== 'function') {
throw new Error('terminal engine chunk exported no FitAddon')
}
return { XTerm: xterm.Terminal, FitAddon: fit.FitAddon }
}
function terminalVendorBundled() {
if (typeof __vendorXterm === 'undefined' || typeof __vendorFit === 'undefined') return null
return terminalVendorShape(__vendorXterm, __vendorFit)
}
function terminalVendorChunkUrl(ownerId) {
try {
const boot = globalThis.__DSH_BOOT__
const rows = boot && Array.isArray(boot.entries) ? boot.entries : []
for (const row of rows) {
if (!row || row.id !== ownerId || typeof row.url !== 'string') continue
const resource = row.url.indexOf('/??')
const revision = row.url.indexOf('&rev=', resource + 3)
if (resource < 0 || revision < 0) return ''
return `${row.url.slice(0, resource)}/${ownerId}/${TERMINAL_VENDOR_CHUNK_FILE}?${row.url.slice(revision + 1)}`
}
} catch {
}
return ''
}
function terminalVendorScriptDetach(record) {
if (!record || record.detached) return
record.detached = true
try {
if (record.script && typeof record.script.remove === 'function') record.script.remove()
} catch {
}
}
function terminalVendorScript(url) {
return new Promise((resolve, reject) => {
const record = { script: null, timer: 0, settled: false, detached: false }
const settle = (error) => {
if (record.settled) return
record.settled = true
terminalVendorScriptPending.delete(record)
if (record.timer) {
clearTimeout(record.timer)
record.timer = 0
}
terminalVendorScriptDetach(record)
if (error) reject(error)
else resolve()
}
const script = document.createElement('script')
record.script = script
script.async = true
script.src = url
script.setAttribute(TERMINAL_VENDOR_SCRIPT_MARK, '')
script.addEventListener('load', () => { settle(null) }, { once: true })
script.addEventListener('error', () => { settle(new Error(`terminal engine chunk failed to load: ${url}`)) }, { once: true })
terminalVendorScriptPending.add(record)
record.timer = setTimeout(() => {
record.timer = 0
settle(new Error(`terminal engine chunk script timed out after ${TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS} ms: ${url}`))
}, TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS)
document.head.appendChild(script)
})
}
function terminalVendorFromGlobal() {
try {
const exported = globalThis[TERMINAL_VENDOR_GLOBAL]
if (!exported) return null
return terminalVendorShape(exported.__vendorXterm, exported.__vendorFit)
} catch {
return null
}
}
async function terminalVendorChunk(ownerId) {
try {
if (typeof require.async === 'function') {
const exported = await require.async(TERMINAL_VENDOR_CHUNK)
return terminalVendorShape(exported && exported.__vendorXterm, exported && exported.__vendorFit)
}
const url = terminalVendorChunkUrl(ownerId)
if (!url) {
throw new Error('terminal engine chunk loading is not supported by this DSH shell')
}
await terminalVendorScript(url)
const exported = globalThis[TERMINAL_VENDOR_GLOBAL]
return terminalVendorShape(exported && exported.__vendorXterm, exported && exported.__vendorFit)
} catch (error) {
const recovered = terminalVendorFromGlobal()
if (recovered) return recovered
throw error
}
}
function terminalVendorPublish(vendor) {
if (!terminalVendorCache) {
terminalVendorCache = vendor
terminalVendorNotifyReady()
}
return terminalVendorCache
}
function terminalVendorNotifyReady() {
const waiters = [...terminalVendorWaiters]
terminalVendorWaiters.clear()
for (const waiter of waiters) {
try { waiter() } catch {   }
}
}
function onTerminalVendorReady(callback) {
if (typeof callback !== 'function') return () => {}
if (terminalVendorCache) return () => {}
terminalVendorWaiters.add(callback)
return () => { terminalVendorWaiters.delete(callback) }
}
function terminalVendorRetryLoad() {
terminalVendorLoading = null
for (const record of terminalVendorScriptPending) terminalVendorScriptDetach(record)
}
function loadTerminalVendor() {
if (terminalVendorCache) return Promise.resolve(terminalVendorCache)
if (terminalVendorLoading) return terminalVendorLoading
let bundled
try {
bundled = terminalVendorBundled()
} catch (error) {
return Promise.reject(error)
}
if (bundled) return Promise.resolve(terminalVendorPublish(bundled))
const pending = terminalVendorChunk(name).then((vendor) => terminalVendorPublish(vendor))
const loading = pending.finally(() => {
if (terminalVendorLoading === loading) terminalVendorLoading = null
})
terminalVendorLoading = loading
return loading
}
function terminalVendorReady() {
return terminalVendorCache
}
const DICT = {
zh: {
'panel.title': 'SSH 远程',
'panel.heading': '远程设备',
'panel.new': '新建连接',
'panel.refresh': '刷新',
'panel.loading': '加载中…',
'panel.state.running': '运行中',
'panel.state.starting': '启动中',
'panel.state.stopped': '已停止',
'panel.state.error': '异常',
'panel.state.unreachable': '主机不可达',
'panel.state.unknown': '未知',
'panel.service': '服务',
'row.newTask': '新建任务',
'row.viewFiles': '查看文件',
'row.deviceSettings': '远程设备设置',
'row.pin': '置顶',
'row.unpin': '取消置顶',
'row.hideFromSidebar': '从侧栏隐藏',
'files.title': '文件',
'files.empty': '空目录',
'files.loading': '加载中…',
'files.failed': '无法加载此目录',
'files.retry': '重试',
'files.binary': '无法预览二进制文件',
'files.truncated': '文件较大，仅显示开头部分',
'files.previewTitle': '预览',
'row.more': '更多操作',
'row.connecting': '连接中',
'row.offline': '离线',
'row.failed': '连接失败',
'row.edit': '编辑项目',
'row.delete': '删除项目',
'row.renameTitle': '编辑项目',
'row.name': '项目名称',
'row.deleteTitle': '删除项目',
'row.deleteBody': '只从本机移除，{device} 上的项目及其他文件不受影响。',
'row.deleting': '正在移除…',
'row.removeFailed': '删除失败',
'z.title.device': '连接远程',
'z.desc.device': '选择保存过的连接，或添加一个新的连接。',
'z.saved': '已保存的设备',
'z.sshHosts': 'SSH config 中的 Host',
'z.empty': '没有匹配的设备，可从下面新建连接。',
'z.newSsh': '新建 SSH 连接',
'z.keyboard': 'Tab / ↑↓ 选择 · Enter 连接 · 点击最近目录直接打开',
'z.title.settings': '新建连接',
'z.type': '连接方式',
'z.ssh': 'SSH',
'z.wsl': 'WSL',
'z.docker': 'Docker',
'z.newWsl': '手动输入 WSL',
'z.newDocker': '手动输入 Docker',
'z.wslSection': 'WSL 发行版',
'z.dockerSection': '运行中的容器',
'z.wslDistro': '发行版',
'z.wslDefaultDistro': '默认发行版',
'z.wslUser': 'Linux 用户',
'z.wslDefaultUser': '默认用户',
'z.wslUserDescription': '留空使用 发行版 默认用户；填写 root 或其他已存在的 Linux 用户后，将以该用户运行 WSL 命令。',
'z.wslRootWarning': 'Root 模式会以 root 运行远程 host、agent 和终端；本次会话创建的文件可能归 root 所有。',
'z.wslInvalidUser': 'Linux 用户名不能包含控制字符、冒号、斜杠或反斜杠，且长度不能超过 64 个字符。',
'z.wslLoading': '正在检测 WSL 发行版...',
'z.wslDetected': '当前设备检测到 {count} 个发行版。',
'z.wslNoDistros': '暂未检测到 WSL 发行版；如果本机已安装 WSL，仍可继续连接默认发行版。',
'z.dockerContainer': '容器',
'z.dockerContainerPlaceholder': '输入容器名或 ID，例如 my-container',
'z.dockerManualHint': '如果运行中的容器列表不完整，可以手动输入容器名或 ID 连接。',
'z.dockerSelectContainer': '选择正在运行的容器',
'z.dockerLoading': '正在检测运行中的容器...',
'z.dockerUnavailable': 'Docker 不可用',
'z.dockerNoContainers': '没有运行中的容器',
'z.dockerInputSelect': '选择运行中的容器',
'z.dockerInputManual': '手动输入容器',
'z.dockerRequired': '容器名或 ID 不能为空',
'z.optionsLoadFailed': '加载本机运行环境列表失败，你仍然可以手动输入连接目标。',
'z.phase.wsl': '正在启动并连接发行版',
'z.phase.docker': '正在连接容器',
'z.phaseSub.ssh': '已连接 SSH 主机',
'z.phaseSub.wsl': '已连接发行版',
'z.phaseSub.docker': '已连接容器',
'z.wslDesc': 'WSL',
'z.importEmpty': '未发现 SSH config Host',
'z.host': '主机',
'z.hostPlaceholder': '输入主机地址或 IP，例如 192.168.1.100',
'z.port': '端口',
'z.username': '用户名',
'z.usernamePlaceholder': '输入用户名，例如 root',
'z.auth': '认证方式',
'z.password': '密码',
'z.privateKey': '私钥',
'z.passwordPlaceholder': '输入 SSH 密码',
'z.keyPlaceholder': '选择或输入私钥文件路径',
'z.passphrase': '私钥口令（可选）',
'z.passphrasePlaceholder': '输入私钥口令',
'z.showPassword': '显示密码',
'z.hidePassword': '隐藏密码',
'z.advanced': '高级选项',
'z.validation.host': '请输入主机',
'z.validation.username': '请输入用户名',
'z.validation.port': '端口须为 1–65535 的整数',
'z.validation.password': '密码不能为空',
'z.validation.key': '私钥路径不能为空',
'z.cancel': '取消',
'z.startConnection': '建立连接',
'z.title.connecting': '建立连接',
'z.desc.failed': '连接失败 · 可重试，或调整配置后再试',
'z.connectingVia': '正在通过 {method} 连接…',
'z.backToList': '返回列表',
'z.renameFailed': '保存失败，请重试',
'z.renameSaving': '保存中…',
'z.chooseKeyFile': '选择私钥文件',
'z.phase.ssh': '正在连接 SSH 主机',
'z.phase.deploy': '部署 dsh 运行时',
'z.minimize': '收起 — 连接将继续进行',
'z.title.directory': '选择目录',
'z.desc.directory': '在 {method} 上选择一个目录作为工作区。',
'z.back': '上一步',
'z.openHere': '在此目录打开工作区',
'z.wizard': '远程连接',
'z.wizard.device': '选择设备',
'z.wizard.connect': '连接',
'z.wizard.directory': '选择目录',
'z.connectionLog': '连接日志',
'z.copyLog': '复制日志',
'z.logLines': '{count} 行',
'z.logEmpty': '等待连接日志输出...',
'z.cancelConnection': '取消连接',
'z.cancelled': '已取消',
'z.leave.title': '要中止当前连接吗？',
'z.leave.desc': '远程连接仍在进行中。如果现在返回上一步或关闭窗口，当前连接尝试会被取消。',
'z.leave.confirm': '中止连接',
'z.phase.identify': '识别设备',
'z.phase.handshake': '启动并检查兼容性',
'z.phase.workspace': '打开项目目录',
'z.phaseSub.identifyExisting': '已连接到设备 {device}',
'z.phaseSub.identifyNew': '新设备 · 尚未安装 dsh 运行时',
'z.phaseSub.uploadFailed': '安装失败：{reason}',
'z.phaseSub.downloading': '正在下载安装包',
'z.etaLeft': '约剩 {left}',
'z.phaseSub.uploading': '正在上传安装包',
'z.phaseSub.extracting': '正在解压服务文件',
'z.phaseSub.verifyingArchive': '正在校验安装包',
'z.phaseSub.verifyingFiles': '正在校验服务文件',
'z.phaseSub.installed': '安装完成，正在启动连接',
'z.phaseSub.deployWaitingConfirm': '等待安装确认…',
'z.phaseSub.restarting': '正在重启远端服务',
'z.phaseSub.readyOnline': '设备已上线，工作区历史已就绪',
'z.phaseSub.workspaceReading': '正在读取 {path}',
'z.install.title': '需要安装 dsh 运行时',
'z.install.target': '目标账号',
'z.install.version': '安装版本',
'z.install.location': '安装位置',
'z.install.size': '安装包占用空间',
'z.install.confirm': '安装并继续',
'z.install.updateTitle': '更新远端服务',
'z.install.updateNote': '远端当前为 dsh {from}，将替换为本机的 dsh {to}。项目、任务、设置和登录信息都会保留。',
'z.install.updateConfirm': '更新远端',
'z.install.unknown': '暂无法获取',
'z.errorDetails': '错误详情',
'z.copyError': '复制错误',
'z.backToConnection': '返回配置',
'z.pasteRecognized': '已识别 {target}',
'z.connectedTo': '已连接到 {device} · 可以选择目录了',
'z.renameHintLong': '首次连接建议改个好记的名字，随时可在 设置 · 远程设备 修改',
'z.search': '搜索设备、Host 或容器',
'z.browserGo': '跳转',
'z.browserShowHidden': '显示隐藏目录',
'z.browserHideHidden': '收起隐藏目录',
'z.browserNoSubdirs': '无子目录',
'z.browserLoading': '加载中...',
'z.browserParent': '..',
'z.connecting': '正在连接…',
'z.status.connected': '已连接',
'z.status.offline': '未连接',
'z.status.connecting': '连接中',
'z.status.failed': '连接失败',
'z.preflightBlocked': '环境检查未通过，先处理下面的检查项',
'z.recent': '最近',
'z.connect': '连接',
'z.phase.create': '启动远程工作区',
'z.background': '在后台继续',
'z.renameDevice': '设备名称',
'z.willOpen': '将打开 {path}',
'z.chooseLater': '稍后选择',
'z.retry': '重试',
'z.hostKeySeen': '主机指纹 {fingerprint}',
'z.hostKeyTrust': '信任新的主机指纹',
'z.openFailed': '无法打开原生工作区，请从左侧工作区列表打开。',
'z.typeLabel': '连接类型',
'z.importFromConfig': '从 SSH config 导入',
'z.importLoading': '加载中...',
'z.configAliasLinked': '已关联 Host {alias}',
'z.configAliasLinkedHint': '修改任一字段会自动解除关联',
'z.configAliasUnlink': '解除关联',
'z.configAliasLoadFailed': 'SSH 配置别名读取失败，仍可手动输入连接信息。',
'z.assetInstallMode': '资源下载方式',
'z.assetInstallMode.local-download-upload': '本机下载后上传',
'z.assetInstallMode.remote-download': '远端服务器下载',
'z.assetInstallModeDescription': '远端服务器下载可减少上传等待，但服务器需要能访问配置的 npm 源，并具备下载、解压和校验工具。',
'z.dockerInputMode': 'Docker',
'z.project.create': '创建项目',
'z.project.name': '项目名称',
'z.project.new': '新项目',
'z.project.device': '设备',
'z.project.thisComputer': '此电脑',
'z.project.addRemoteDevice': '添加远程设备…',
'z.project.existingHint': '这台设备上已有项目？',
'z.project.existingAction': '添加到侧栏',
'z.project.folders': '源文件夹',
'z.project.browseHint': 'dsh 可读取和编辑这些文件夹',
'z.project.connectAndBrowse': '连接并选择文件夹',
'z.project.connectAndBrowseHint': '设备当前{status}，点击后先连接',
'z.project.addSourceFolder': '添加文件夹',
'z.project.primary': '主要',
'z.project.removeFolder': '移除文件夹',
'z.project.cancel': '取消',
'z.project.trustFolderTitle': '信任此文件夹吗？',
'z.project.trustFolderDescription': 'dsh 可在当前权限设置允许的范围内读取、编辑这些文件夹中的文件，并运行命令。请仅在你信任列出的所有文件夹时继续。',
'z.project.trustFolderConfirm': '信任文件夹并创建',
'z.project.switchDevice': '切换设备？',
'z.project.switchDeviceDescription': '将清除已选文件夹，项目名称保留。',
'z.project.noExisting': '此设备上没有已有项目',
'z.project.deviceStatus.online': '在线',
'z.project.deviceStatus.offline': '离线',
'z.project.deviceStatus.connecting': '连接中',
'z.project.deviceStatus.pending': '需要处理',
'z.project.deviceStatus.failed': '连接失败',
'z.project.createFailed': '创建项目失败',
'z.folder.title': '选择文件夹',
'z.folder.pathPlaceholder': '输入路径',
'z.folder.select': '选择文件夹',
'z.folder.errorUnavailable': '无法打开此目录，请检查目录是否存在以及是否有访问权限，或选择其他目录。',
'z.settings.newConnection': '新建连接',
'z.settings.addAndConnect': '添加并连接',
'settings.title': '远程设备',
'settings.editConnectionTitle': '编辑连接',
'settings.editConnectionDescription': '连接信息将在下次连接时生效，不会改变已有项目和任务。',
'settings.setDefault': '设为默认连接',
'device.status.online': '已连接',
'device.status.connecting': '连接中',
'device.status.offline': '无连接',
'device.status.failed': '连接失败',
'device.status.stopped': '已停止',
'device.status.disconnected': '已断开',
'device.status.updating': '更新中',
'device.showAllProjects': '显示全部 ({count})',
'device.showLessProjects': '收起',
'device.lastOnline': '最近在线 {time}',
'device.infoUnavailable': '暂无法获取',
'device.version': '版本',
'device.copyDeviceId': '复制设备 ID',
'device.diagnostics': '运行诊断',
'device.updateNow': '更新到 {version}',
'onboarding.title': '连接一台远程设备',
'onboarding.lead': '远程工作区就是让 dsh 跑在另一台机器上，项目、会话、终端都在本机 dsh 里用。',
'onboarding.step1': '填一个能 SSH 登录的地址',
'onboarding.step1Hint': '主机、端口、用户名，密码或私钥都行；也可以从 ~/.ssh/config 导入。',
'onboarding.step2': '选一个远端目录',
'onboarding.step2Hint': '插件会把 dsh 运行时装在那台机器上并常驻，重启后任务还在。',
'onboarding.step3': '在侧栏点开项目就能用',
'onboarding.step3Hint': '聊天、终端、文件都在 dsh 里；远程项目和本地项目一样出现在侧栏。',
'onboarding.note': '支持 Linux 主机、本机 WSL 和 Docker 容器。',
'onboarding.dismiss': '不再提示',
'reconnect.title': '{count} 台设备没有自动连上',
'reconnect.detail': '{names}。远端任务仍在运行，只是本机还没接上。',
'reconnect.retry': '重试',
'reconnect.retrying': '重连中…',
'reconnect.dismiss': '忽略',
'diag.title': '诊断',
'diag.lead': '这是 {device} 的只读检查结果，不会安装、重启或改动任何东西。',
'diag.running': '正在检查远端环境…',
'diag.rerun': '重新检查',
'diag.copy': '复制报告',
'diag.copied': '已复制',
'diag.verdictOk': '一切正常，可以直接开始聊天。',
'diag.verdictWarn': '{count} 项需要注意，但通常不影响使用。',
'diag.verdictBlocked': '{count} 项必须先解决，否则连不上。',
'diag.environment': '环境检查',
'diag.runtime': '运行时',
'diag.localTarget': '本机版本',
'diag.remoteTarget': '远端安装位置',
'diag.noWorkspace': '这台设备还没有项目',
'diag.service': '远端服务',
'diag.serviceActive': '运行中',
'diag.serviceStopped': '未运行',
'diag.hostKey': '主机指纹',
'diag.hostKeyUnknown': '尚未记录（首次连接时会记住）',
'diag.logs': '最近日志',
'diag.state.ok': '正常',
'diag.state.warn': '注意',
'diag.state.error': '需解决',
'diag.state.skip': '跳过',
'device.edit': '编辑',
'device.disconnect': '断开',
'device.connect': '连接',
'device.reinstallRemoteService': '重新安装远端服务',
'device.reinstallRemoteServiceHint': '用本机版本重新安装，保留项目和任务',
'device.reinstallRemoteServiceTitle': '重新安装远端服务？',
'device.reinstallRemoteServiceDescription': '将在 {source} 上重新安装 DSH {version}。损坏的程序文件会被替换，项目、任务、设置和登录信息都会保留。',
'device.reinstallRemoteServiceConfirm': '重新安装',
'device.restartRemoteService': '重启远端服务',
'device.restartRemoteServiceTitle': '重启远端服务？',
'device.restartRemoteServiceDescription': '这会重启此设备上的远端服务，运行中的任务会中断，服务恢复后可继续使用。',
'device.stopRemoteService': '停止远端服务',
'device.stopRemoteServiceTitle': '停止远端服务？',
'device.stopRemoteServiceDescription': '这会中断此设备上所有运行中的任务，这些任务不会自动续跑。',
'device.removeDevice': '移除设备',
'device.removeDeviceTitle': '移除这个设备？',
'device.removeDeviceDescription': '将删除本机上的全部连接、凭据和项目记录，不影响远端服务与数据。',
'device.hideProjectDeviceNames': '隐藏项目行设备名',
'device.hideProjectDeviceNamesDescription': '在任务列表的项目行中隐藏远程设备名，悬停仍可查看。',
'device.startupAutoReconnect': '启动时自动重连',
'device.startupAutoReconnectDescription': '启动时自动重连最近 7 天内在线过的设备。修改在下次启动时生效。',
'device.recentLog': '查看最近日志',
'device.noLogs': '暂无设备日志。',
'settings.deviceName': '设备名',
'settings.deviceNameRequired': '设备名不能为空。',
'settings.host': '主机',
'settings.port': '端口',
'settings.username': '用户名',
'settings.keepSavedSecret': '留空以保留已保存的凭据',
'settings.hostKey': '主机密钥校验',
'settings.hostKeyAcceptNew': '首次信任（accept-new）',
'settings.hostKeyVerify': '严格校验（verify）',
'settings.hostKeyOff': '关闭校验（off）',
'settings.saveChanges': '保存更改',
'settings.saved': '已保存',
'settings.saving': '保存中…',
'settings.cancel': '取消',
'job.title': '远程操作',
'job.running': '执行中…',
'job.succeeded': '完成',
'job.failed': '失败',
'job.close': '关闭',
'job.copyLog': '复制日志',
'api.timeout': '请求超时，请检查设备连接',
'common.ok': '确定',
'common.cancel': '取消',
'common.back': '返回',
'common.close': '关闭',
'common.save': '保存',
'common.delete': '删除',
'common.edit': '编辑',
'common.loading': '加载中…',
'common.unknownError': '未知错误',
'common.hostNotFound': '设备不存在',
'common.none': '无',
'common.refresh': '刷新'
},
en: {
'panel.title': 'SSH Remote',
'panel.heading': 'Remote devices',
'panel.new': 'New connection',
'panel.refresh': 'Refresh',
'panel.loading': 'Loading…',
'panel.state.running': 'Running',
'panel.state.starting': 'Starting',
'panel.state.stopped': 'Stopped',
'panel.state.error': 'Error',
'panel.state.unreachable': 'Unreachable',
'panel.state.unknown': 'Unknown',
'panel.service': 'Service',
'row.newTask': 'New task',
'row.viewFiles': 'Show files',
'row.deviceSettings': 'Remote device settings',
'row.pin': 'Pin',
'row.unpin': 'Unpin',
'row.hideFromSidebar': 'Hide from sidebar',
'files.title': 'Files',
'files.empty': 'Empty folder',
'files.loading': 'Loading…',
'files.failed': 'Could not load this folder',
'files.retry': 'Retry',
'files.binary': 'Could not preview a binary file',
'files.truncated': 'Large file; showing the beginning only',
'files.previewTitle': 'Preview',
'row.more': 'More actions',
'row.connecting': 'Connecting',
'row.offline': 'Offline',
'row.failed': 'Connection failed',
'row.edit': 'Edit project',
'row.delete': 'Delete project',
'row.renameTitle': 'Edit project',
'row.name': 'Project name',
'row.deleteTitle': 'Delete project',
'row.deleteBody': 'Removed from this machine only. The project and other files on {device} are unaffected.',
'row.deleting': 'Removing…',
'row.removeFailed': 'Delete failed',
'z.title.device': 'Connect to remote',
'z.desc.device': 'Pick a saved connection, or add a new one.',
'z.saved': 'Saved devices',
'z.sshHosts': 'Hosts in SSH config',
'z.empty': 'No matching device. Add a new connection below.',
'z.newSsh': 'New SSH connection',
'z.keyboard': 'Tab / ↑↓ select · Enter connect · click a recent directory to open it',
'z.title.settings': 'New connection',
'z.type': 'Connection type',
'z.ssh': 'SSH',
'z.wsl': 'WSL',
'z.docker': 'Docker',
'z.newWsl': 'Enter WSL manually',
'z.newDocker': 'Enter Docker manually',
'z.wslSection': 'WSL distributions',
'z.dockerSection': 'Running containers',
'z.wslDistro': 'Distribution',
'z.wslDefaultDistro': 'Default distribution',
'z.wslUser': 'Linux user',
'z.wslDefaultUser': 'Default user',
'z.wslUserDescription': 'Leave empty to use the distribution default user. Enter root or another existing Linux user to run WSL commands as that user.',
'z.wslRootWarning': 'Root mode runs the remote host, agent and terminal as root; files created by this session may be owned by root.',
'z.wslInvalidUser': 'Linux user names cannot contain control characters, colons, slashes or backslashes, and must be at most 64 characters.',
'z.wslLoading': 'Detecting WSL distribution...',
'z.wslDetected': 'WSL distributions detected on this device: {count}',
'z.wslNoDistros': 'No WSL distributions were detected. You can still connect to the default distribution if WSL is installed.',
'z.dockerContainer': 'Container',
'z.dockerContainerPlaceholder': 'Enter container name or ID, e.g. my-container',
'z.dockerManualHint': 'If the running container list is incomplete, enter a container name or ID manually to connect.',
'z.dockerSelectContainer': 'Choose a running container',
'z.dockerLoading': 'Detecting running containers...',
'z.dockerUnavailable': 'Docker is unavailable',
'z.dockerNoContainers': 'No running containers',
'z.dockerInputSelect': 'Select a running container',
'z.dockerInputManual': 'Enter a container manually',
'z.dockerRequired': 'Container name or ID is required',
'z.optionsLoadFailed': 'Could not load local runtime options. You can still enter values manually.',
'z.phase.wsl': 'Starting and connecting to distribution',
'z.phase.docker': 'Connecting to container',
'z.phaseSub.ssh': 'Connected to the SSH host',
'z.phaseSub.wsl': 'Connected to the distribution',
'z.phaseSub.docker': 'Connected to the container',
'z.wslDesc': 'WSL',
'z.importEmpty': 'No Host found in SSH config',
'z.host': 'Host',
'z.hostPlaceholder': 'Enter a host name or IP, e.g. 192.168.1.100',
'z.port': 'Port',
'z.username': 'Username',
'z.usernamePlaceholder': 'Enter a username, e.g. root',
'z.auth': 'Authentication',
'z.password': 'Password',
'z.privateKey': 'Private key',
'z.passwordPlaceholder': 'Enter the SSH password',
'z.keyPlaceholder': 'Select or enter a private key path',
'z.passphrase': 'Key passphrase (optional)',
'z.passphrasePlaceholder': 'Enter the key passphrase',
'z.showPassword': 'Show password',
'z.hidePassword': 'Hide password',
'z.advanced': 'Advanced options',
'z.validation.host': 'Host is required',
'z.validation.username': 'Username is required',
'z.validation.port': 'Port must be an integer between 1 and 65535',
'z.validation.password': 'Password cannot be empty',
'z.validation.key': 'Private key path is required',
'z.cancel': 'Cancel',
'z.startConnection': 'Establish link',
'z.title.connecting': 'Connecting',
'z.desc.failed': 'Connection failed · retry, or adjust the settings',
'z.connectingVia': 'Connecting via {method}…',
'z.backToList': 'Back to devices',
'z.renameFailed': 'Save failed, try again',
'z.renameSaving': 'Saving…',
'z.chooseKeyFile': 'Choose private key file',
'z.phase.ssh': 'Connecting to the SSH host',
'z.phase.deploy': 'Deploying the dsh runtime',
'z.minimize': 'Minimize — the connection keeps running',
'z.title.directory': 'Choose a directory',
'z.desc.directory': 'Pick a directory on {method} as the workspace.',
'z.back': 'Back',
'z.openHere': 'Open workspace here',
'z.wizard': 'Remote connection',
'z.wizard.device': 'Device',
'z.wizard.connect': 'Connect',
'z.wizard.directory': 'Directory',
'z.connectionLog': 'Connection log',
'z.copyLog': 'Copy log',
'z.logLines': '{count} lines',
'z.logEmpty': 'Waiting for connection output...',
'z.phase.identify': 'Identify device',
'z.phase.handshake': 'Start and check compatibility',
'z.phase.workspace': 'Open project directory',
'z.phaseSub.identifyExisting': 'Connected to device {device}',
'z.phaseSub.identifyNew': 'New device · dsh runtime not installed',
'z.phaseSub.uploadFailed': 'Install failed: {reason}',
'z.phaseSub.downloading': 'Downloading the package',
'z.etaLeft': '{left} left',
'z.phaseSub.uploading': 'Uploading the package',
'z.phaseSub.extracting': 'Extracting service files',
'z.phaseSub.verifyingArchive': 'Verifying the package',
'z.phaseSub.verifyingFiles': 'Verifying service files',
'z.phaseSub.installed': 'Installed, starting the connection',
'z.phaseSub.deployWaitingConfirm': 'Waiting for install confirmation…',
'z.phaseSub.restarting': 'Restarting the remote service',
'z.phaseSub.readyOnline': 'Device online, workspace history ready',
'z.phaseSub.workspaceReading': 'Reading {path}',
'z.install.title': 'dsh runtime install required',
'z.install.target': 'Target account',
'z.install.version': 'Install version',
'z.install.location': 'Install location',
'z.install.size': 'Package size',
'z.install.confirm': 'Install and continue',
'z.install.updateTitle': 'Update remote service',
'z.install.updateNote': 'The remote runs dsh {from}; it will be replaced with dsh {to} from this computer. Projects, tasks, settings and sign-in data are kept.',
'z.install.updateConfirm': 'Update remote',
'z.install.unknown': 'Unavailable',
'z.errorDetails': 'Error details',
'z.copyError': 'Copy error',
'z.backToConnection': 'Back to configuration',
'z.pasteRecognized': 'Recognized {target}',
'z.cancelConnection': 'Cancel connection',
'z.cancelled': 'Cancelled',
'z.leave.title': 'Stop this connection?',
'z.leave.desc': 'The remote connection is still in progress. Going back or closing the window now cancels this attempt.',
'z.leave.confirm': 'Stop connection',
'z.connectedTo': 'Connected to {device} · choose a directory',
'z.renameHintLong': 'A short name is easier to recognise; change it later in Settings · Remote devices',
'z.search': 'Search devices, hosts or containers',
'z.browserGo': 'Go',
'z.browserShowHidden': 'Show hidden folders',
'z.browserHideHidden': 'Hide hidden folders',
'z.browserNoSubdirs': 'No subfolders',
'z.browserLoading': 'Loading...',
'z.browserParent': '..',
'z.connecting': 'Connecting…',
'z.status.connected': 'Connected',
'z.status.offline': 'Disconnected',
'z.status.connecting': 'Connecting',
'z.status.failed': 'Connection failed',
'z.preflightBlocked': 'Environment checks failed — fix the items below',
'z.recent': 'Recent',
'z.connect': 'Connect',
'z.phase.create': 'Starting the remote workspace',
'z.background': 'Continue in background',
'z.renameDevice': 'Device name',
'z.willOpen': 'Will open {path}',
'z.chooseLater': 'Choose later',
'z.retry': 'Retry',
'z.hostKeySeen': 'Host key {fingerprint}',
'z.hostKeyTrust': 'Trust the new host key',
'z.openFailed': 'Could not open the native workspace; open it from the sidebar list.',
'z.typeLabel': 'Connection type',
'z.importFromConfig': 'Import from SSH config',
'z.importLoading': 'Loading...',
'z.configAliasLinked': 'Linked to Host {alias}',
'z.configAliasLinkedHint': 'Editing any field removes the link',
'z.configAliasUnlink': 'Unlink',
'z.configAliasLoadFailed': 'Could not read SSH config aliases; you can still enter the connection manually.',
'z.assetInstallMode': 'Resource download',
'z.assetInstallMode.local-download-upload': 'Download locally, then upload',
'z.assetInstallMode.remote-download': 'Download on the remote server',
'z.assetInstallModeDescription': 'Remote download avoids upload waits, but the server must reach the configured npm registry and provide download, extraction and verification tools.',
'z.dockerInputMode': 'Docker',
'z.project.create': 'Create project',
'z.project.name': 'Project name',
'z.project.new': 'New project',
'z.project.device': 'Device',
'z.project.thisComputer': 'This computer',
'z.project.addRemoteDevice': 'Add remote device…',
'z.project.existingHint': 'Project already on this device?',
'z.project.existingAction': 'Add to sidebar',
'z.project.folders': 'Source folders',
'z.project.browseHint': 'dsh can read and edit these folders',
'z.project.connectAndBrowse': 'Connect and choose folder',
'z.project.connectAndBrowseHint': 'Device is {status}; it will connect first',
'z.project.addSourceFolder': 'Add folder',
'z.project.primary': 'Primary',
'z.project.removeFolder': 'Remove folder',
'z.project.cancel': 'Cancel',
'z.project.trustFolderTitle': 'Trust this folder?',
'z.project.trustFolderDescription': 'dsh can read and edit files in these folders and run commands within your current permission settings. Continue only if you trust every folder listed.',
'z.project.trustFolderConfirm': 'Trust folders and create',
'z.project.switchDevice': 'Switch device?',
'z.project.switchDeviceDescription': 'Selected folders will be cleared; the project name is kept.',
'z.project.noExisting': 'No existing project on this device',
'z.project.deviceStatus.online': 'Online',
'z.project.deviceStatus.offline': 'Offline',
'z.project.deviceStatus.connecting': 'Connecting',
'z.project.deviceStatus.pending': 'Needs attention',
'z.project.deviceStatus.failed': 'Connection failed',
'z.project.createFailed': 'Could not create the project',
'z.folder.title': 'Choose folder',
'z.folder.pathPlaceholder': 'Enter a path',
'z.folder.select': 'Choose folder',
'z.folder.errorUnavailable': 'Could not open this folder. Check that it exists and is accessible, or choose another folder.',
'z.settings.newConnection': 'New connection',
'z.settings.addAndConnect': 'Add and connect',
'settings.title': 'Remote devices',
'settings.editConnectionTitle': 'Edit connection',
'settings.editConnectionDescription': 'Connection changes apply the next time you connect; existing projects and tasks are not affected.',
'settings.setDefault': 'Set as default connection',
'device.status.online': 'Connected',
'device.status.connecting': 'Connecting',
'device.status.offline': 'No connection',
'device.status.failed': 'Connection failed',
'device.status.stopped': 'Stopped',
'device.status.disconnected': 'Disconnected',
'device.status.updating': 'Updating',
'device.showAllProjects': 'Show all ({count})',
'device.showLessProjects': 'Show less',
'device.lastOnline': 'Last online {time}',
'device.infoUnavailable': 'Unavailable',
'device.version': 'Version',
'device.copyDeviceId': 'Copy device ID',
'device.diagnostics': 'Run diagnostics',
'device.updateNow': 'Update to {version}',
'onboarding.title': 'Connect a remote device',
'onboarding.lead': 'A remote workspace runs dsh on another machine — projects, sessions and terminals all stay inside your local dsh.',
'onboarding.step1': 'Enter an address you can SSH into',
'onboarding.step1Hint': 'Host, port and user; a password or a private key. ~/.ssh/config can be imported.',
'onboarding.step2': 'Pick a remote directory',
'onboarding.step2Hint': 'The plugin installs a persistent dsh runtime there, so tasks survive reboots.',
'onboarding.step3': 'Open the project from the sidebar',
'onboarding.step3Hint': 'Chat, terminal and files all live in dsh; the project appears in the sidebar like a local one.',
'onboarding.note': 'Works with Linux hosts, local WSL, and Docker containers.',
'onboarding.dismiss': 'Do not show again',
'reconnect.title': 'Devices that did not reconnect: {count}',
'reconnect.detail': '{names}. Remote tasks keep running; this computer just is not attached yet.',
'reconnect.retry': 'Retry',
'reconnect.retrying': 'Reconnecting…',
'reconnect.dismiss': 'Ignore',
'diag.title': 'Diagnostics',
'diag.lead': 'A read-only report for {device}. Nothing is installed, restarted or changed.',
'diag.running': 'Checking the remote environment…',
'diag.rerun': 'Check again',
'diag.copy': 'Copy report',
'diag.copied': 'Copied',
'diag.verdictOk': 'Everything looks fine — you can start chatting right away.',
'diag.verdictWarn': 'Checks to review: {count}; usually not blocking.',
'diag.verdictBlocked': 'Checks to fix before it can connect: {count}.',
'diag.environment': 'Environment',
'diag.runtime': 'Runtime',
'diag.localTarget': 'This computer',
'diag.remoteTarget': 'Remote install path',
'diag.noWorkspace': 'No project on this device yet',
'diag.service': 'Remote service',
'diag.serviceActive': 'running',
'diag.serviceStopped': 'not running',
'diag.hostKey': 'Host fingerprint',
'diag.hostKeyUnknown': 'Not recorded yet (remembered on first connect)',
'diag.logs': 'Recent log',
'diag.state.ok': 'OK',
'diag.state.warn': 'Check',
'diag.state.error': 'Fix',
'diag.state.skip': 'Skipped',
'device.edit': 'Edit',
'device.disconnect': 'Disconnect',
'device.connect': 'Connect',
'device.reinstallRemoteService': 'Reinstall remote service',
'device.reinstallRemoteServiceHint': 'Uses this computer\'s version. Projects and tasks are kept.',
'device.reinstallRemoteServiceTitle': 'Reinstall the remote service?',
'device.reinstallRemoteServiceDescription': 'DSH {version} will be reinstalled on {source}. Damaged program files are replaced. Projects, tasks, settings, and sign-in information are kept.',
'device.reinstallRemoteServiceConfirm': 'Reinstall',
'device.restartRemoteService': 'Restart remote service',
'device.restartRemoteServiceTitle': 'Restart the remote service?',
'device.restartRemoteServiceDescription': 'This restarts the remote service on this device. Running tasks are interrupted and the service is usable again once it recovers.',
'device.stopRemoteService': 'Stop remote service',
'device.stopRemoteServiceTitle': 'Stop the remote service?',
'device.stopRemoteServiceDescription': 'This interrupts all running tasks on this device. They will not resume automatically.',
'device.removeDevice': 'Remove device',
'device.removeDeviceTitle': 'Remove this device?',
'device.removeDeviceDescription': 'This removes all local connections, credentials, and project records. Remote services and data are not affected.',
'device.hideProjectDeviceNames': 'Hide device names in project rows',
'device.hideProjectDeviceNamesDescription': 'Hide remote device names in task list project rows. Hover to view them.',
'device.startupAutoReconnect': 'Reconnect automatically at startup',
'device.startupAutoReconnectDescription': 'Reconnects devices seen online in the last 7 days at startup. Changes take effect on the next startup.',
'device.recentLog': 'View recent logs',
'device.noLogs': 'No device logs yet.',
'settings.deviceName': 'Device name',
'settings.deviceNameRequired': 'Device name is required.',
'settings.host': 'Host',
'settings.port': 'Port',
'settings.username': 'Username',
'settings.keepSavedSecret': 'Leave blank to keep the saved credential',
'settings.hostKey': 'Host key check',
'settings.hostKeyAcceptNew': 'Trust on first use (accept-new)',
'settings.hostKeyVerify': 'Strict (verify)',
'settings.hostKeyOff': 'Off',
'settings.saveChanges': 'Save changes',
'settings.saved': 'Saved',
'settings.saving': 'Saving…',
'settings.cancel': 'Cancel',
'job.title': 'Remote operation',
'job.running': 'Running…',
'job.succeeded': 'Completed',
'job.failed': 'Failed',
'job.close': 'Close',
'job.copyLog': 'Copy log',
'api.timeout': 'Request timed out; check the device connection',
'common.ok': 'OK',
'common.cancel': 'Cancel',
'common.back': 'Back',
'common.close': 'Close',
'common.save': 'Save',
'common.delete': 'Delete',
'common.edit': 'Edit',
'common.loading': 'Loading…',
'common.unknownError': 'Unknown error',
'common.hostNotFound': 'Device not found',
'common.none': 'None',
'common.refresh': 'Refresh'
}
}
const LANG_KEY = 'dsh-ssh-remote.lang'
function normalizeLang(tag) {
return String(tag || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
}
function savedLang() {
try {
const saved = window.localStorage.getItem(LANG_KEY)
if (saved === 'zh' || saved === 'en') return saved
} catch {
}
return ''
}
function hostLang() {
try {
if (typeof document === 'undefined' || document === null) return ''
const tag = document.documentElement && document.documentElement.lang
if (typeof tag === 'string' && tag.trim() !== '') return normalizeLang(tag)
} catch {
}
return ''
}
let SAVED_LANG = savedLang()
function readLang() {
return SAVED_LANG || hostLang() || normalizeLang(typeof navigator === 'undefined' ? '' : navigator.language)
}
let LANG = readLang()
function langMode() {
return SAVED_LANG || 'follow'
}
function currentLang() {
return readLang()
}
function isEnglishUi() {
return currentLang() === 'en'
}
function setLangMode(mode) {
const next = mode === 'zh' || mode === 'en' ? mode : 'follow'
const before = currentLang()
try {
if (next === 'follow') window.localStorage.removeItem(LANG_KEY)
else window.localStorage.setItem(LANG_KEY, next)
SAVED_LANG = next === 'follow' ? '' : next
} catch {
SAVED_LANG = savedLang()
}
if (currentLang() !== before) window.location.reload()
}
function setLang(next) {
setLangMode(next === 'en' ? 'en' : 'zh')
}
function t(key, vars) {
const dict = DICT[LANG] || DICT.en
let text = dict[key] ?? DICT.en[key] ?? key
if (vars) {
for (const [name, value] of Object.entries(vars)) {
text = text.replaceAll(`{${name}}`, () => String(value))
}
}
return text
}
const tLookup = t
t = (key, vars) => {
LANG = readLang()
return tLookup(key, vars)
}
const FAILURE_EN = {
'config-parse-failed': 'The SSH config file could not be parsed.',
'config-write-failed': 'The SSH config file could not be written.',
'edit-not-found': 'This edit session has ended.',
'editor-unavailable': 'The local editor is not available.',
'file-binary': 'This is a binary file and cannot be opened as text.',
'file-is-directory': 'That path is a folder, not a file.',
'file-missing': 'The file or folder does not exist or cannot be read.',
'file-remote-changed': 'The remote file changed on the server.',
'file-too-large': 'The file is too large for this channel.',
'forward-bind-failed': 'The local port could not be bound.',
'forward-remote-denied': 'The remote server refused the port forward.',
'known-host-not-found': 'That host-key record no longer exists.',
'preflight-failed': 'The remote environment did not pass the install checks.',
'proxy-hop-denied': 'The jump host refused the port forward.',
'proxy-hop-failed': 'The jump device could not connect or forward to the target.',
'proxy-hop-loop': 'The jump chain loops or is too long.',
'proxy-jump-missing': 'The jump device for this route is missing.',
'remote-authentication-failed': 'SSH authentication failed.',
'remote-authentication-key-missing': 'The stored credential could not be read.',
'remote-authentication-unsupported': 'The server asks for a verification method this plugin does not support.',
'remote-connection-closed': 'The SSH connection closed unexpectedly.',
'remote-connection-timeout': 'The SSH operation timed out.',
'remote-host-key-changed': 'The host key does not match the recorded fingerprint.',
'remote-host-not-found': 'The host name could not be resolved.',
'remote-host-unreachable': 'The host is unreachable.',
'route-all-failed': 'Every route to this device failed.',
'route-none': 'This device has no usable route.',
'runtime-disk-low': 'The remote home is low on disk space.',
'runtime-install-failed': 'Installing the npm package failed.',
'runtime-node-engine': 'The remote Node version is too old for this build.',
'runtime-no-service-manager': 'The remote host has no systemd; the service must run under setsid.',
'runtime-permission': 'The remote directory is not writable.',
'runtime-port-in-use': 'The target port is already in use.',
'runtime-registry-unreachable': 'The remote host cannot reach the npm registry.',
'runtime-sudo-required': 'Installing the system service needs root or sudo.',
'runtime-unsupported-platform': 'The remote service needs Linux systemd or setsid.',
'runtime-version-invalid': 'The dsh version is not valid.',
'source-server-lock-operation-failed': 'The remote install lock could not be created, read or removed.',
'source-server-lock-recovery-required': 'The remote install lock state cannot be confirmed.',
'source-server-lock-release-failed': 'The remote install lock could not be released.',
'source-server-update-in-progress': 'Another desktop is updating the remote service.',
'ssh-agent-unavailable': 'No usable ssh-agent was found.',
'terminal-closed': 'This terminal is already closed.',
'terminal-limit': 'The terminal limit for this device is reached.',
'terminal-offline': 'The terminal could not reach the host.',
'transfer-busy': 'Another transfer is still running.',
'transfer-cancelled': 'The transfer was cancelled.',
'transfer-connection-lost': 'The connection dropped during the transfer.',
'transfer-local-disk-full': 'The local disk is full.',
'transfer-not-found': 'That transfer is no longer tracked.',
'transfer-permission-denied': 'That path cannot be read or written.',
'transfer-remote-disk-full': 'The remote disk is full.',
'transfer-source-missing': 'The local source file is missing.',
'transfer-target-changed': 'The source or target file changed during the transfer.',
'transfer-verify-failed': 'The size check after the transfer did not match.'
}
const CJK_TEXT = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{2fa1f}]/u
const FAILURE_EN_GENERIC = 'The request failed.'
function apiPath(path) {
return window.location && window.location.protocol === 'dsh-app:' ? `/api${path}` : path
}
function rawFailureMessage(data, status) {
return (data && (data.error || data.message)) || `HTTP ${status}`
}
const SPEC_T_FIELD_LIMIT = 64
function specTField(value) {
return typeof value === 'string' && value.length <= SPEC_T_FIELD_LIMIT ? value : ''
}
function failureUiIsEnglish() {
if (typeof isEnglishUi === 'function') return isEnglishUi()
return String(document.documentElement.lang || '').toLowerCase().startsWith('en')
}
function apiFailureMessage(data, status) {
const raw = rawFailureMessage(data, status)
if (!CJK_TEXT.test(raw)) return raw
if (!failureUiIsEnglish()) return raw
return FAILURE_EN[String(data?.code || '')] || FAILURE_EN_GENERIC
}
async function api(method, path, body) {
const options = { method, headers: {} }
let controller = null
let timer = null
if (typeof AbortController === 'function') {
controller = new AbortController()
options.signal = controller.signal
timer = setTimeout(() => controller.abort(), 15000)
}
if (body !== undefined) {
options.headers['content-type'] = 'application/json'
options.body = JSON.stringify(body)
}
try {
const response = await fetch(apiPath(path), options)
const data = await response.json().catch(() => ({}))
if (!response.ok || data.ok === false) {
const failure = new Error(apiFailureMessage(data, response.status))
failure.code = data?.code || ''
failure.reason = data?.reason || ''
failure.hint = failureUiIsEnglish()
? (data?.hintEn || data?.hint || '')
: (data?.hint || data?.hintEn || '')
failure.retryable = data?.retryable
failure.stage = specTField(data?.stage)
failure.action = specTField(data?.action)
const raw = rawFailureMessage(data, response.status)
if (raw !== failure.message) failure.rawMessage = raw
if (data?.hop === 'jump') {
failure.hop = 'jump'
const hopDevice = data?.hopDevice
if (hopDevice && typeof hopDevice === 'object') {
failure.hopDevice = {
id: String(hopDevice.id || ''),
name: String(hopDevice.name || ''),
address: String(hopDevice.address || '')
}
}
const causeCode = data?.causeCode || data?.cause?.code
if (typeof causeCode === 'string' && causeCode) failure.causeCode = causeCode
}
throw failure
}
return data
} catch (error) {
if (error?.name === 'AbortError') throw new Error(t('api.timeout'))
throw error
} finally {
if (timer) clearTimeout(timer)
}
}
    const CSS_PARTS = []
    const CSS_IDS = new Set()
    function addCss(cssText, id) {
      if (typeof cssText !== 'string' || cssText.length === 0) return
      if (typeof id === 'string') {
        if (CSS_IDS.has(id)) return
        CSS_IDS.add(id)
      }
      CSS_PARTS.push(cssText)
    }
    const CSS = `.sshR-root,.rem-ui{--ssh-bg:var(--dsw-alias-bg-base);--ssh-layer:var(--dsw-alias-bg-layer-1);--ssh-label:var(--dsw-alias-label-primary);--ssh-muted:var(--dsw-alias-label-secondary);--ssh-tertiary:var(--dsw-alias-label-tertiary);--ssh-border:var(--dsw-alias-border-l1);--ssh-hover:var(--dsw-alias-interactive-bg-hover);--ssh-accent:var(--dsw-alias-state-business-primary);--ssh-danger:var(--dsw-alias-state-error-primary);--ssh-ok:var(--dsw-alias-state-success-primary);--ssh-warn:var(--dsw-alias-state-warn-primary);--ssh-radius:var(--dsw-radius-md);color:var(--ssh-label);font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.sshR-panel{box-sizing:border-box;height:100%;overflow:auto;padding:28px 32px 48px}
.sshR-sub{color:var(--ssh-muted);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);margin:0;max-width:760px}
.sshR-btn{appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;border:0.5px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--ssh-label);padding:0 10px;font-family:var(--dsw-font-family);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.sshR-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.sshR-btn:disabled{opacity:.4;cursor:not-allowed}
.sshR-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-btn.primary{background:var(--dsw-alias-button-primary-fill);border-color:transparent;color:var(--dsw-alias-label-primary-foreground)}
.sshR-btn.primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.sshR-btn.danger{color:var(--ssh-danger)}
.sshR-btn.small{height:24px;padding:0 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-btn.ghost{background:transparent;border-color:transparent}
.sshR-btn.ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-btn.outline{border-color:var(--dsw-alias-border-l3);background:transparent}
.sshR-btn.outline:hover:not(:disabled){border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover)}
.sshR-empty{border:1px dashed var(--ssh-border);border-radius:var(--ssh-radius);padding:32px;text-align:center;color:var(--ssh-muted);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-errorBox{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 5%,transparent);border-radius:var(--ssh-radius);padding:12px;margin-bottom:12px;font-size:var(--dsw-font-xxs-12-font-size);white-space:pre-wrap;word-break:break-word}
.sshR-field{margin-bottom:12px}
.sshR-field>label,.sshR-fieldLabel{display:block;font-size:var(--dsw-font-xs-13-font-size);color:var(--ssh-muted);margin-bottom:6px}
.sshR-input,.sshR-select{box-sizing:border-box;width:100%;height:32px;border:0.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-1);color:var(--ssh-label);border-radius:var(--dsw-radius-md);padding:0 8px;font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);outline:none;transition:border-color .12s ease}
.sshR-input:focus,.sshR-select:focus{border-color:var(--dsw-alias-state-business-primary)}
.sshR-row{display:flex;gap:10px;align-items:flex-end}
.sshR-row>.sshR-field{flex:1;margin-bottom:0}
.sshR-check{display:flex;align-items:center;gap:6px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);margin:8px 0;color:var(--ssh-label);cursor:pointer}
.sshR-check input{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.sshR-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--ssh-muted);line-height:var(--dsw-font-xxs-12-line-height);margin:4px 0 0}
.sshR-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.sshR-inline>.sshR-input,.sshR-inline>.sshR-select{flex:1 1 12rem;width:auto;min-width:0}
.sshR-hostPick{display:flex;flex-direction:column;gap:6px}
.sshR-hostOption{appearance:none;text-align:left;border:0.5px solid var(--ssh-border);background:var(--ssh-bg);color:var(--ssh-label);border-radius:var(--ssh-radius);padding:9px 11px;font:inherit;font-size:var(--dsw-font-xs-13-font-size);cursor:pointer;display:flex;align-items:center;gap:10px}
.sshR-hostOption:hover{background:var(--ssh-hover)}
.sshR-hostOption.active{border-color:var(--dsw-alias-state-business-primary);background:var(--dsw-alias-interactive-bg-hover)}
.sshR-hostName{font-weight:600}
.sshR-hostAddr{font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--ssh-muted);flex:1;word-break:break-all}
.sshR-hostMeta{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--ssh-muted);border:1px solid var(--ssh-border);border-radius:999px;padding:1px 6px}
@media (max-width:720px){.sshR-panel{padding:18px 14px 40px}}
.rem-ui{--rem-font:var(--dsw-font-family);--rem-mono:var(--dsw-font-markdown-code-block-font-family);--rem-bg:var(--dsw-alias-bg-base);--rem-dialog:var(--dsw-alias-bg-layer-2);--rem-fg:var(--dsw-alias-label-primary);--rem-fg-subtle:var(--dsw-alias-label-secondary);--rem-fg-subtlest:var(--dsw-alias-label-tertiary);--rem-muted:var(--dsw-alias-label-tertiary);--rem-border:var(--dsw-alias-border-l2);--rem-border-hover:var(--dsw-alias-border-l4);--rem-surface:var(--dsw-alias-markdown-code-block);--rem-hover:var(--dsw-alias-interactive-bg-hover);--rem-surface-hover:var(--dsw-alias-interactive-bg-hover);--rem-selected:var(--dsw-alias-bg-module-platform);--rem-input:var(--dsw-alias-bg-layer-1);--rem-input-focused:var(--dsw-alias-bg-layer-1);--rem-input-border:var(--dsw-alias-border-l3);--rem-input-border-hover:var(--dsw-alias-border-l4);--rem-input-border-focus:var(--dsw-alias-state-business-primary);--rem-primary:var(--dsw-alias-button-primary-fill);--rem-primary-fg:var(--dsw-alias-label-primary-foreground);--rem-secondary:var(--dsw-alias-bg-module-platform);--rem-menu:var(--dsw-menu-surface-fill);--rem-menu-hover:var(--dsw-alias-interactive-bg-hover);--rem-success:var(--dsw-alias-state-success-primary);--rem-success-surface:var(--dsw-alias-state-success-tertiary);--rem-success-fg:var(--dsw-alias-state-success-primary);--rem-warning:var(--dsw-alias-state-warn-primary);--rem-warning-surface:var(--dsw-alias-state-warn-tertiary);--rem-warning-fg:var(--dsw-alias-state-warn-label);--rem-danger:var(--dsw-alias-state-error-primary);--rem-danger-surface:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);--rem-danger-fg:var(--dsw-alias-state-error-primary);--rem-progress:var(--dsw-alias-state-business-primary);--rem-progress-surface:var(--dsw-alias-state-business-tertiary);--rem-ssh-surface:var(--dsw-alias-state-business-tertiary);--rem-ssh-border:color-mix(in srgb,var(--dsw-alias-state-business-primary) 32%,transparent);--rem-ssh-fg:var(--dsw-alias-state-business-primary);--rem-wsl-surface:var(--dsw-alias-state-success-tertiary);--rem-wsl-border:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,transparent);--rem-wsl-fg:var(--dsw-alias-state-success-primary);--rem-docker-surface:color-mix(in srgb,var(--dsw-alias-state-done-primary) 12%,transparent);--rem-docker-border:color-mix(in srgb,var(--dsw-alias-state-done-primary) 32%,transparent);--rem-docker-fg:var(--dsw-alias-state-done-primary);--rem-brand:var(--dsw-alias-state-business-primary);font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg)}
.rem-ui *,.rem-ui *::before,.rem-ui *::after{box-sizing:border-box}
.rem-overlay{position:fixed;inset:0;z-index:60;background:var(--dsw-alias-bg-mask-1);-webkit-backdrop-filter:var(--dsw-mask-blur);backdrop-filter:var(--dsw-mask-blur)}
.rem-dialog{position:fixed;top:10vh;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;width:calc(100vw - 2rem);max-width:42rem;max-height:calc(90dvh - 1rem);overflow:hidden;border-radius:var(--dsw-radius-xl);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-dialog);color:var(--rem-fg);box-shadow:var(--dsw-elevation-prominent);font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-body{display:flex;min-width:0;min-height:0;flex:1;flex-direction:column;gap:12px;overflow:hidden;padding:16px}
@media (min-width:40rem){.rem-body{gap:16px;padding:24px}}
.rem-head{display:flex;flex-direction:column;gap:16px}
.rem-head-top{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.rem-head-titles{display:flex;min-width:0;flex-direction:column;gap:4px}
.rem-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rem-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-desc{margin:0;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg-subtle);text-wrap:pretty}
.rem-preview{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-head-actions{display:flex;flex-shrink:0;align-items:center;gap:4px}
.rem-wizard-nav{display:flex;align-items:center;gap:8px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-wizard{display:flex;align-items:center;gap:8px;list-style:none;margin:0;padding:0}
.rem-wizard li{display:flex;min-width:0;align-items:center;gap:8px;color:var(--rem-muted)}
.rem-wizard li[data-current]{font-weight:500;color:var(--rem-fg)}
.rem-wizard-sep{width:20px;height:1px;background:var(--rem-border)}
.rem-wizard-dot{display:flex;width:16px;height:16px;flex-shrink:0;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-wizard li[data-current] .rem-wizard-dot{border-color:var(--rem-primary);background:var(--rem-primary);color:var(--rem-primary-fg)}
.rem-wizard-dot svg{width:10px;height:10px}
.rem-btn{display:inline-flex;height:28px;flex-shrink:0;align-items:center;justify-content:center;gap:4px;white-space:nowrap;border-radius:var(--dsw-radius-sm);border:0.5px solid transparent;background:transparent;padding:0 10px;font-family:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-fg);cursor:pointer;transition:background-color .12s,color .12s,border-color .12s;outline:none;user-select:none}
.rem-btn:disabled{pointer-events:none;opacity:.4;cursor:not-allowed}
.rem-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.rem-btn svg{pointer-events:none;flex-shrink:0;width:14px;height:14px}
.rem-btn-default{background:var(--rem-primary);color:var(--rem-primary-fg)}
.rem-btn-default:hover{background:var(--dsw-alias-button-primary-hover)}
.rem-btn-outline{background:transparent;color:var(--rem-fg);box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l3)}
.rem-btn-outline:hover{box-shadow:inset 0 0 0 0.5px var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover)}
.rem-btn-secondary{background:var(--dsw-alias-bg-module-platform);color:var(--rem-fg)}
.rem-btn-secondary:hover{background:var(--dsw-alias-interactive-bg-hover)}
.rem-btn-ghost{background:transparent;color:var(--rem-fg)}
.rem-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--rem-fg)}
.rem-btn-sm{height:24px;padding:0 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-btn-icon{width:28px;height:28px;padding:0;border-radius:var(--dsw-radius-sm)}
.rem-btn-icon svg{width:14px;height:14px}
.rem-btn.h9{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-btn.muted{color:var(--rem-muted)}
.rem-btn.muted:hover{color:var(--rem-fg)}
.rem-btn.big{height:40px;min-width:0;padding:0 20px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:500}
.rem-input{box-sizing:border-box;width:100%;height:32px;min-width:0;border:0.5px solid var(--rem-input-border);border-radius:var(--dsw-radius-md);background:var(--rem-input);padding:0 8px;font-family:var(--rem-font);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg);outline:none;transition:border-color .12s,background-color .12s;-webkit-appearance:none;appearance:none}
.rem-input::placeholder{color:var(--rem-fg-subtlest)}
.rem-input:hover{border-color:var(--rem-input-border-hover)}
.rem-input:focus{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}
.rem-input.mono{font-family:var(--rem-mono)}
.rem-input.mono::placeholder{font-family:var(--rem-font)}
.rem-input.invalid{border-color:var(--rem-danger)}
.rem-input.as-button{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;text-align:left;overflow:hidden}
.rem-input.as-button span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-input.as-button svg{width:14px;height:14px;flex-shrink:0;color:var(--rem-muted)}
.rem-input.as-button:disabled{cursor:not-allowed;opacity:.5}
.rem-input.h7{height:28px}
.rem-input.h8{height:32px}
.rem-seg{display:flex;width:fit-content;max-width:100%;gap:2px;padding:4px;overflow:hidden;border-radius:var(--dsw-radius-md);border:0;background:var(--dsw-alias-interactive-bg-hover)}
.rem-seg button{display:inline-flex;min-height:28px;min-width:0;align-items:center;justify-content:center;gap:6px;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:500;white-space:nowrap;cursor:pointer;transition:color .12s,background-color .12s}
.rem-seg button+button{border-left:0}
.rem-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--rem-fg)}
.rem-seg button:not([aria-pressed=true]):not(:disabled):hover{color:var(--rem-fg)}
.rem-seg button:disabled{cursor:not-allowed;opacity:.4}
.rem-step-device{display:flex;min-height:0;flex:1;flex-direction:column;gap:16px}
.rem-search-wrap{position:relative}
.rem-search-icon{position:absolute;left:12px;top:50%;width:16px;height:16px;transform:translateY(-50%);color:var(--rem-muted);pointer-events:none}
.rem-search-icon svg{width:16px;height:16px}
.rem-search-input{height:36px;padding-left:36px}
.rem-scroll{min-height:0;flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:16px}
.rem-section-title{margin:0 0 8px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);text-wrap:pretty}
.rem-section-mono{margin-left:8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-device-item{margin-bottom:8px}
.rem-device{display:flex;width:100%;align-items:center;gap:12px;border-radius:var(--dsw-radius-sm);padding:8px;text-align:left;background:transparent;border:0;color:var(--rem-fg);font:inherit;cursor:pointer}
.rem-device:hover{background:var(--rem-hover)}
.rem-device:focus-visible{background:var(--rem-hover);outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.rem-device:disabled{opacity:.5;pointer-events:none}
.rem-device-icon{display:flex;width:32px;height:32px;flex-shrink:0;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);background:var(--rem-surface);color:var(--rem-muted)}
.rem-device-icon-ssh{background:var(--rem-ssh-surface);color:var(--rem-ssh-fg)}
.rem-device-icon-wsl{background:var(--rem-wsl-surface);color:var(--rem-wsl-fg)}
.rem-device-icon-docker{background:var(--rem-docker-surface);color:var(--rem-docker-fg)}
.rem-device-icon svg{width:16px;height:16px}
.rem-device-main{min-width:0;flex:1}
.rem-device-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size);font-weight:500}
.rem-device-desc{display:block;word-break:break-all;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-chips{margin-left:52px;display:flex;flex-wrap:wrap;gap:4px}
.rem-chip{display:flex;max-width:100%;align-items:center;gap:4px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-surface);padding:2px 8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);cursor:pointer;line-height:var(--dsw-font-xxs-12-line-height)}
.rem-chip:hover{background:var(--rem-hover)}
.rem-chip svg{width:12px;height:12px;flex-shrink:0}
.rem-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-new-row{display:flex;flex-wrap:wrap;gap:8px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-kbd-hint{margin:0;border-top:1px solid var(--rem-border);padding-top:12px;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);text-wrap:pretty}
.rem-badge{display:inline-flex;height:20px;width:fit-content;flex-shrink:0;align-items:center;gap:4px;white-space:nowrap;border-radius:999px;border:0;padding:1px 8px;font-size:var(--dsw-font-xxxs-11-font-size);font-weight:500;line-height:17px}
.rem-badge svg{width:12px;height:12px}
.rem-badge-dot{width:6px;height:6px;border-radius:50%;flex:none}
.rem-badge-neutral{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-bg-module-platform)}
.rem-badge-neutral .rem-badge-dot{background:var(--dsw-alias-state-idle-primary)}
.rem-badge-success{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.rem-badge-success .rem-badge-dot{background:var(--dsw-alias-state-success-primary)}
.rem-badge-progress{color:var(--dsw-alias-state-business-primary);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
.rem-badge-progress .rem-badge-dot{background:var(--dsw-alias-state-business-primary);animation:rem-pulse 2s cubic-bezier(.4,0,.6,1) infinite}
.rem-badge-danger{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.rem-badge-danger .rem-badge-dot{background:var(--dsw-alias-state-error-primary)}
.rem-badge-ssh{color:var(--rem-ssh-fg);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent)}
.rem-badge-wsl{color:var(--rem-wsl-fg);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.rem-badge-docker{color:var(--rem-docker-fg);background:var(--rem-docker-surface)}
.rem-form{display:flex;min-height:0;flex:1;flex-direction:column}
.rem-form-scroll{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:16px;padding-right:4px}
.rem-type-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.rem-fields{display:flex;flex-direction:column;gap:16px}
.rem-field{display:block;min-width:0}
.rem-grid-host{display:grid;grid-template-columns:minmax(0,1fr) 6rem;gap:12px}
.rem-auth-row{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.rem-field-err{margin:6px 0 0;display:flex;align-items:flex-start;gap:4px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger)}
.rem-field-err svg{width:14px;height:14px;margin-top:2px;flex-shrink:0}
.rem-hint{margin:6px 0 0;font-size:var(--dsw-font-xxs-12-font-size);display:flex;align-items:flex-start;gap:6px;color:var(--rem-muted);text-wrap:pretty}
.rem-hint-warning{color:var(--rem-warning-fg)}
.rem-hint-success{color:var(--rem-success-fg)}
.rem-truncate.muted{color:var(--rem-muted)}
.rem-adv-toggle{display:inline-flex;height:24px;align-items:center;gap:4px;margin-left:-4px;padding:0 4px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-muted);font:inherit;font-size:var(--dsw-font-s-14-font-size);cursor:pointer}
.rem-adv-toggle:hover{background:var(--rem-hover);color:var(--rem-fg)}
.rem-adv-toggle svg{width:14px;height:14px;transition:transform .15s}
.rem-adv-toggle[aria-expanded=true] svg{transform:rotate(90deg)}
.rem-adv-panel{display:flex;flex-direction:column;gap:12px;padding-top:8px}
.rem-pwd{position:relative}
.rem-pwd .rem-input{padding-right:40px}
.rem-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);display:inline-flex;width:24px;height:24px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-fg);cursor:pointer}
.rem-eye:hover{background:var(--rem-hover)}
.rem-eye svg{width:16px;height:16px}
.rem-form-foot{margin-top:20px;display:flex;align-items:center;justify-content:space-between;gap:8px;border-top:1px solid var(--rem-border);padding-top:16px}
.rem-form-foot.end{justify-content:flex-end}
.rem-import-wrap{position:relative}
.rem-docker-picker{position:relative}
.rem-input.as-button.docker-trigger{width:100%;height:36px;font-weight:400}
.rem-docker-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:6;display:flex;flex-direction:column;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.rem-docker-search{height:32px;width:calc(100% - 8px);margin:2px 4px}
.rem-docker-list{display:flex;max-height:14rem;flex-direction:column;gap:1px;overflow:auto;scroll-padding-block:4px}
.rem-docker-empty{display:flex;min-height:32px;align-items:center;gap:8px;padding:16px 12px;border-radius:var(--dsw-radius-sm);font-size:var(--dsw-font-s-14-font-size);color:var(--rem-muted)}
.rem-docker-item{display:flex;min-height:32px;align-items:center;gap:8px;padding:4px 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);text-align:left;cursor:pointer}
.rem-docker-item:hover,.rem-docker-item[data-selected=true]{background:var(--rem-menu-hover)}
.rem-docker-item-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-docker-item svg{flex-shrink:0;color:var(--rem-muted)}
.rem-import-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:5;display:flex;max-height:15rem;width:20rem;max-width:calc(100vw - 2rem);flex-direction:column;gap:2px;overflow:auto;overscroll-behavior:contain;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.rem-connect{display:flex;min-height:0;flex:1;flex-direction:column;gap:24px}
.rem-connect-scroll{display:flex;min-height:0;flex:1;flex-direction:column;gap:16px;overflow-y:auto}
.rem-conn-head{display:flex;flex-shrink:0;flex-direction:column;gap:4px}
.rem-conn-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rem-conn-title{margin:0;font-size:var(--dsw-font-s-14-font-size);font-weight:600}
.rem-conn-target{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-phases{list-style:none;margin:0;padding:4px 0;display:flex;flex-shrink:0;flex-direction:column;gap:2px}
.rem-phase{position:relative;display:flex;min-width:0;flex-shrink:0;align-items:flex-start;gap:12px;border-radius:var(--dsw-radius-sm);padding:8px 10px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-phase[data-status=active]{background:var(--rem-surface)}
.rem-phase-line{position:absolute;left:20px;top:32px;bottom:0;border-left:1px solid var(--rem-border)}
.rem-phase-dot{position:relative;z-index:1;margin-top:2px;display:flex;width:20px;height:20px;flex-shrink:0;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--rem-border);color:var(--rem-muted)}
.rem-phase-dot svg{width:12px;height:12px}
.rem-phase[data-status=complete] .rem-phase-dot{border-color:var(--rem-success);background:var(--rem-success-surface);color:var(--rem-success-fg)}
.rem-phase[data-status=active] .rem-phase-dot{border-color:var(--rem-progress);color:var(--rem-progress)}
.rem-phase[data-status=failed] .rem-phase-dot{border-color:var(--rem-danger);color:var(--rem-danger)}
.rem-dotmark{width:6px;height:6px;border-radius:50%;background:currentColor}
.rem-phase-main{min-width:0;flex:1}
.rem-phase-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rem-phase-title{color:var(--rem-fg)}
.rem-phase[data-status=pending] .rem-phase-title{color:var(--rem-muted)}
.rem-phase[data-status=active] .rem-phase-title{font-weight:600}
.rem-phase-time{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);font-variant-numeric:tabular-nums}
.rem-phase-sub{margin:2px 0 0;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);word-break:break-word}
.rem-log{display:flex;flex-direction:column}
.rem-log-toggle{display:inline-flex;height:24px;align-self:flex-start;align-items:center;gap:4px;border:0;background:transparent;padding:0;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);cursor:pointer}
.rem-log-toggle svg{width:14px;height:14px;transition:transform .15s}
.rem-log-toggle[aria-expanded=true] svg{transform:rotate(90deg)}
.rem-log-count{color:var(--rem-muted)}
.rem-log-box{margin-top:4px;display:flex;max-height:12rem;flex-direction:column;gap:4px;overflow-y:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-log-line{display:flex;min-width:0;width:100%;color:var(--rem-fg)}
.rem-log-level{margin:0 8px}
.rem-log-empty{display:flex;align-items:center;justify-content:center;padding:8px 0;color:var(--rem-muted)}
.rem-connect-foot{display:flex;flex-shrink:0;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-status-block{display:flex;flex-direction:column;gap:8px;border-radius:var(--dsw-radius-xs);border:1px solid var(--rem-danger);background:var(--rem-danger-surface);padding:12px 14px;color:var(--rem-danger-fg)}
.rem-status-title{display:flex;align-items:center;gap:8px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);font-weight:500}
.rem-status-title svg{width:16px;height:16px;flex-shrink:0}
.rem-status-reason{margin:0;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-status-hint{display:flex;align-items:flex-start;gap:6px;margin:0;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg)}
.rem-status-hint svg{width:14px;height:14px;flex-shrink:0;margin-top:1px;opacity:.7}
.rem-error-details{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-error-details summary{cursor:pointer;font-size:var(--dsw-font-xxxs-11-font-size)}
.rem-error-details pre{margin:6px 0;max-height:8rem;overflow:auto;font-size:var(--dsw-font-xxxs-11-font-size);white-space:pre-wrap;word-break:break-word}
.rem-status-actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:2px}
.rem-install-card{margin-top:8px;display:flex;flex-direction:column;gap:8px;border-radius:var(--dsw-radius-xs);border:1px solid var(--rem-border);background:var(--rem-bg);padding:12px 14px;font-size:var(--dsw-font-xxs-12-font-size)}
.rem-install-title{display:flex;align-items:center;gap:8px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);font-weight:500}
.rem-install-title svg{width:16px;height:16px;flex-shrink:0}
.rem-install-note{margin:0;color:var(--rem-muted);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.rem-install-grid{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:16px;row-gap:4px;margin:0;font-size:var(--dsw-font-xxxs-11-font-size)}
.rem-install-grid dt{color:var(--rem-muted)}
.rem-install-grid dd{margin:0;font-family:var(--rem-mono);word-break:break-word}
.rem-install-grid dd.break{word-break:break-all}
.rem-install-actions{display:flex;flex-wrap:wrap;gap:8px;padding-top:2px}
.rem-progress{display:flex;flex-direction:column;gap:4px;margin-top:4px}
.rem-progress-text{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);font-variant-numeric:tabular-nums}
.rem-progress-bar{height:4px;max-width:24rem;overflow:hidden;border-radius:999px;background:var(--rem-surface)}
.rem-progress-fill{height:100%;border-radius:999px;background:var(--rem-progress)}
.rem-connect-checks{margin-top:6px;padding-top:8px;border-top:1px solid var(--rem-border)}
.rem-log-copy{align-self:flex-end;border:0;background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-xxxs-11-font-size);cursor:pointer;padding:2px 4px}
.rem-log-copy:hover{text-decoration:underline}
.rem-dir{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px}
.rem-dir-scroll{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px;overflow-y:auto}
.rem-connected{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;border-radius:var(--dsw-radius-sm);background:var(--rem-success-surface);padding:8px 12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-success-fg)}
.rem-connected-left{display:flex;min-width:0;align-items:center;gap:8px}
.rem-connected-left svg{width:16px;height:16px;flex-shrink:0}
.rem-rename{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.rem-rename-label{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-rename .rem-input{height:28px;max-width:16rem;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size)}
.rem-rename-hint{font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-recent{display:flex;min-width:0;flex-direction:column;gap:6px}
.rem-recent-label{display:block;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-recent-chips{display:flex;min-width:0;flex-wrap:wrap;gap:8px}
.rem-recent-chip{display:inline-flex;max-width:100%;height:auto;align-items:center;gap:4px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:transparent;padding:4px 8px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-fg);text-align:left;cursor:pointer;transition:background-color .15s,border-color .15s}
.rem-recent-chip:hover{border-color:var(--rem-border-hover);background:color-mix(in oklab,var(--rem-input) 50%,transparent)}
.rem-recent-chip[data-selected=true]{background:var(--rem-secondary);border-color:transparent}
.rem-recent-chip svg{width:14px;height:14px;flex-shrink:0;color:var(--rem-muted)}
.rem-recent-chip span{word-break:break-all;white-space:normal;text-align:left}
.rem-browser-wrap{display:flex;min-height:12rem;flex-shrink:0;overflow:hidden}
.rem-willopen{margin:0;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-all}
.rem-dir-foot{display:flex;align-items:center;justify-content:flex-end;gap:12px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-dir-foot .rem-later{margin-right:auto}
.rem-browser{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-surface);padding:12px}
.rem-browser-form{display:flex;flex-direction:column;gap:8px}
@media (min-width:40rem){.rem-browser-form{flex-direction:row}}
.rem-browser-form .rem-input{height:36px;flex:1;min-width:0}
.rem-browser-actions{display:flex;gap:8px}
.rem-browser-actions .rem-btn{height:36px;min-width:0;padding:0 12px}
.rem-browser-list{display:flex;min-height:6rem;max-height:16rem;flex:1;flex-direction:column;overflow-y:auto;border-radius:var(--dsw-radius-sm);background:var(--rem-bg)}
.rem-browser-row{display:flex;width:100%;flex-shrink:0;cursor:pointer;align-items:center;gap:8px;padding:8px 12px;border:0;background:transparent;color:var(--rem-fg);font:inherit;font-size:var(--dsw-font-s-14-font-size);text-align:left;transition:background-color .15s}
.rem-browser-row:hover{background:color-mix(in oklab,var(--rem-hover) 50%,transparent)}
.rem-browser-row svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-browser-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-browser-up{height:40px;padding:0 12px}
.rem-browser-empty{padding:16px;text-align:center;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-browser-error{font-size:var(--dsw-font-s-14-font-size);color:var(--rem-danger)}
.rem-error{display:flex;align-items:flex-start;gap:12px;border-radius:var(--dsw-radius-sm);background:var(--rem-danger-surface);padding:12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger-fg)}
.rem-error svg{width:16px;height:16px;margin-top:2px;flex-shrink:0}
.rem-scroll::-webkit-scrollbar,.rem-form-scroll::-webkit-scrollbar,.rem-connect-scroll::-webkit-scrollbar,.rem-dir-scroll::-webkit-scrollbar,.rem-browser-list::-webkit-scrollbar,.rem-log-box::-webkit-scrollbar{width:8px;height:8px}
.rem-scroll::-webkit-scrollbar-track,.rem-form-scroll::-webkit-scrollbar-track,.rem-connect-scroll::-webkit-scrollbar-track,.rem-dir-scroll::-webkit-scrollbar-track,.rem-browser-list::-webkit-scrollbar-track,.rem-log-box::-webkit-scrollbar-track{background:transparent}
.rem-scroll::-webkit-scrollbar-thumb,.rem-form-scroll::-webkit-scrollbar-thumb,.rem-connect-scroll::-webkit-scrollbar-thumb,.rem-dir-scroll::-webkit-scrollbar-thumb,.rem-browser-list::-webkit-scrollbar-thumb,.rem-log-box::-webkit-scrollbar-thumb{background:var(--rem-border);border-radius:999px}
.rem-scroll::-webkit-scrollbar-thumb:hover,.rem-form-scroll::-webkit-scrollbar-thumb:hover,.rem-connect-scroll::-webkit-scrollbar-thumb:hover,.rem-dir-scroll::-webkit-scrollbar-thumb:hover,.rem-browser-list::-webkit-scrollbar-thumb:hover,.rem-log-box::-webkit-scrollbar-thumb:hover{background:var(--rem-border-hover)}
.rem-scroll::-webkit-scrollbar-button,.rem-form-scroll::-webkit-scrollbar-button,.rem-connect-scroll::-webkit-scrollbar-button,.rem-dir-scroll::-webkit-scrollbar-button,.rem-browser-list::-webkit-scrollbar-button,.rem-log-box::-webkit-scrollbar-button{display:none}
.rem-device-link{border:0;background:transparent;padding:0;color:var(--rem-muted);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.rem-device-link:hover{color:var(--rem-fg)}
.rem-device-link:disabled{opacity:.5;cursor:not-allowed}
.rem-device-menu{max-height:32rem}
.rem-import-menu.rem-device-menu,.rem-floating-menu.rem-import-menu.rem-device-menu{max-height:min(32rem,calc(100vh - 2rem))}
.rem-switch{box-sizing:border-box;position:relative;display:inline-flex;width:36px;height:20px;flex:none;align-items:center;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);padding:2px;cursor:pointer;transition:background .12s ease}
.rem-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}
.rem-switch span{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb);transform:translateX(0);transition:transform .12s ease}
.rem-switch[aria-checked=true] span{transform:translateX(16px)}
.rem-switch:disabled{opacity:.5;cursor:not-allowed}
.rem-btn.danger{color:var(--rem-danger)}
.rem-dialog.rem-modal{top:50%;transform:translate(-50%,-50%)}
.rem-modal-body{min-height:0;flex:1;overflow:auto}
.rem-modal-foot{display:flex;justify-content:flex-end;gap:8px;border-top:1px solid var(--rem-border);padding-top:12px}
.rem-pre{margin:0;max-height:24rem;overflow:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg);white-space:pre-wrap;word-break:break-word}
.rem-diag-lead{margin:0 0 12px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-diag-loading{display:flex;align-items:center;gap:8px;padding:24px 4px;font-size:var(--dsw-font-xs-13-font-size);color:var(--rem-muted)}
.rem-diag-verdict{display:flex;align-items:center;gap:8px;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:10px 12px;font-size:var(--dsw-font-xs-13-font-size);font-weight:500}
.rem-diag-verdict.is-ok{color:var(--rem-success-fg)}
.rem-diag-verdict.is-warn{color:var(--rem-warning-fg)}
.rem-diag-verdict.is-error{color:var(--rem-danger)}
.rem-diag-section{margin-top:16px}
.rem-diag-title{margin:0 0 8px;font-size:var(--dsw-font-xxs-12-font-size);font-weight:600;color:var(--rem-muted)}
.rem-diag-checks{display:flex;margin:0;padding:0;list-style:none;flex-direction:column;gap:8px}
.rem-diag-check{display:flex;align-items:flex-start;gap:8px;font-size:var(--dsw-font-xs-13-font-size)}
.rem-diag-check>svg{flex:none;margin-top:2px;color:var(--rem-muted)}
.rem-diag-check.is-ok>svg{color:var(--rem-success-fg)}
.rem-diag-check.is-warn>svg{color:var(--rem-warning-fg)}
.rem-diag-check.is-error>svg{color:var(--rem-danger)}
.rem-diag-check-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.rem-diag-check-title{font-weight:500}
.rem-diag-check-detail{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);word-break:break-word}
.rem-diag-check-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-diag-check-state{flex:none;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted);text-transform:uppercase;letter-spacing:.04em}
.rem-diag-grid{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0;font-size:var(--dsw-font-xs-13-font-size)}
.rem-diag-grid dt{color:var(--rem-muted)}
.rem-diag-grid dd{margin:0;min-width:0;word-break:break-word}
.rem-diag-log{margin:0;max-height:12rem;overflow:auto;border-radius:var(--dsw-radius-sm);border:1px solid var(--rem-border);background:var(--rem-bg);padding:8px 12px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--rem-fg);white-space:pre-wrap;word-break:break-word}
.rem-diag-foot{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px}
.rem-diag-foot-right{display:flex;align-items:center;gap:8px}
.rem-onboarding{border:1px solid var(--rem-border);border-radius:var(--dsw-radius-md);background:var(--rem-dialog);padding:16px}
.rem-onboarding-head{display:flex;align-items:flex-start;gap:10px}
.rem-onboarding-icon{display:flex;height:32px;width:32px;flex:none;align-items:center;justify-content:center;border-radius:var(--dsw-radius-sm);background:var(--rem-hover);color:var(--rem-fg)}
.rem-onboarding-title{margin:0;font-size:var(--dsw-font-s-14-font-size);font-weight:600}
.rem-onboarding-lead{margin:2px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-muted)}
.rem-onboarding-steps{display:flex;margin:14px 0 0;padding:0;list-style:none;flex-direction:column;gap:10px}
.rem-onboarding-step{display:flex;gap:10px}
.rem-onboarding-index{display:flex;height:20px;width:20px;flex:none;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--rem-border);font-size:var(--dsw-font-xxxs-11-font-size);color:var(--rem-muted)}
.rem-onboarding-step-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);font-weight:500}
.rem-onboarding-step-detail{margin:2px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-muted)}
.rem-onboarding-note{margin:14px 0 0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-onboarding-actions{display:flex;margin-top:12px;align-items:center;gap:12px}
.rem-reconnect-banner{position:fixed;left:16px;bottom:16px;z-index:60;display:flex;width:min(400px,calc(100vw - 32px));align-items:flex-start;gap:10px;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);padding:12px 14px;box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.rem-reconnect-banner>svg{flex:none;margin-top:2px;color:var(--rem-warning-fg)}
.rem-reconnect-main{min-width:0;flex:1}
.rem-reconnect-title{margin:0;font-weight:500}
.rem-reconnect-detail{margin:2px 0 0;color:var(--rem-muted);line-height:var(--dsw-font-xxs-12-line-height)}
.rem-reconnect-actions{display:flex;flex:none;flex-direction:column;align-items:flex-end;gap:4px}
@keyframes rem-spin{to{transform:rotate(360deg)}}
@keyframes rem-pulse{50%{opacity:.5}}
.rem-ui .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.rem-import-btn{display:inline-flex;height:32px;flex-shrink:0;align-items:center;gap:6px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:0 8px;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-muted);cursor:pointer}
.rem-import-btn:hover{background:var(--rem-hover);color:var(--rem-fg)}
.rem-import-btn:disabled{cursor:not-allowed;opacity:.5}
.rem-import-btn svg{width:14px;height:14px;flex-shrink:0}
.rem-import-btn .rem-chev{width:14px;height:14px;transition:transform .15s}
.rem-import-btn[aria-expanded=true] .rem-chev{transform:rotate(180deg)}
.rem-alias-row{display:flex;flex-wrap:wrap;align-items:center;gap:1px 12px}
.rem-alias-chip{display:inline-flex;height:28px;align-items:center;gap:6px;border:1px solid var(--rem-ssh-border);border-radius:var(--dsw-radius-sm);background:var(--rem-ssh-surface);padding:0 2px 0 8px;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-ssh-fg)}
.rem-alias-chip>span{max-width:16rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-alias-chip svg{width:14px;height:14px;flex-shrink:0}
.rem-alias-chip button{display:inline-flex;width:20px;height:20px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:inherit;cursor:pointer}
.rem-alias-chip button:hover{background:var(--rem-hover)}
.rem-alias-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted)}
.rem-adv-group{display:flex;flex-direction:column;gap:6px}
.rem-adv-group .rem-seg{flex-wrap:wrap;width:auto}
.rem-adv-group .rem-seg button{white-space:normal;text-align:center;padding:4px 12px}
.rem-adv-desc{margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-muted);text-wrap:pretty}
.rem-create-center{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;padding:16px;pointer-events:none}
.rem-create-center .rem-dialog{pointer-events:auto}
.rem-dialog.rem-create{position:relative;top:auto;left:auto;transform:none;width:100%;max-width:32rem;max-height:calc(100vh - 4rem);gap:16px;padding:22px 24px 24px}
.rem-floating-menu{position:fixed;max-height:min(70vh,20rem);overflow-y:auto}
.rem-floating-menu.rem-import-menu{max-height:15rem}
.rem-create-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.rem-create-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-create-body{display:flex;min-height:0;flex-direction:column;gap:20px;overflow-y:auto}
.rem-create-field{display:grid;min-width:0;gap:6px}
.rem-create-field>.sshR-fieldLabel,.rem-adv-group>.sshR-fieldLabel,.rem-auth-row>.sshR-fieldLabel{margin-bottom:0}
.rem-create-input{height:32px;border-radius:var(--dsw-radius-md)}
.rem-select-wrap{position:relative;min-width:0}
.rem-select-trigger{display:flex;box-sizing:border-box;width:100%;min-width:0;height:32px;align-items:center;gap:8px;border:0.5px solid var(--rem-input-border);border-radius:var(--dsw-radius-md);background:var(--rem-input);padding:0 8px;font:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-select-trigger:hover{border-color:var(--rem-input-border-hover);background:var(--rem-input)}
.rem-select-trigger[aria-expanded=true]{border-color:var(--rem-input-border-focus);background:var(--rem-input-focused)}
.rem-select-trigger:disabled{cursor:not-allowed;opacity:.5}
.rem-select-trigger>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-select-trigger>svg{width:14px;height:14px;flex-shrink:0;margin-left:auto;color:var(--rem-muted)}
.rem-select-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:9;display:flex;flex-direction:column;max-height:18rem;overflow-y:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--rem-menu);padding:4px;box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.rem-select-item{display:flex;min-height:32px;width:100%;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:4px 8px 4px 28px;position:relative;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-select-item:hover:not([data-selected=true]){background:var(--rem-hover)}
.rem-select-item[data-selected=true]{background:var(--rem-selected);font-weight:500}
.rem-select-item[data-selected=true]:hover{background:var(--rem-selected)}
.rem-select-item[data-selected=true] .rem-select-check{color:var(--dsw-alias-state-business-primary)}
.rem-select-check{position:absolute;left:6px;display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;color:var(--rem-fg)}
.rem-select-check svg{width:14px;height:14px}
.rem-select-sep{height:1px;margin:4px -4px;background:var(--rem-border)}
.rem-select-add{gap:8px;padding-left:8px;color:var(--rem-fg)}
.rem-select-add svg{width:16px;height:16px;color:var(--rem-fg-subtle)}
.rem-device-label{display:flex;width:100%;min-width:0;align-items:center;gap:8px}
.rem-device-label>svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-device-label-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-device-status{display:flex;flex-shrink:0;align-items:center;gap:6px;margin-left:auto;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-device-status-dot{width:8px;height:8px;border-radius:999px}
.rem-device-status[data-status=online] .rem-device-status-dot{background:var(--rem-success)}
.rem-device-status[data-status=offline] .rem-device-status-dot{border:1px solid var(--rem-fg-subtlest)}
.rem-device-status[data-status=connecting] .rem-device-status-dot{background:var(--rem-progress);animation:rem-pulse 2s cubic-bezier(.4,0,.6,1) infinite}
.rem-device-status[data-status=pending] .rem-device-status-dot{background:var(--rem-warning)}
.rem-device-status[data-status=failed] .rem-device-status-dot{background:var(--rem-danger)}
.rem-existing-hint{display:flex;flex-wrap:wrap;align-items:center;gap:0 4px;margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-link{display:inline-flex;align-items:center;gap:2px;border:0;background:none;padding:0;font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--rem-brand);text-decoration:underline;text-underline-offset:4px;cursor:pointer}
.rem-link:hover{text-decoration-thickness:2px}
.rem-link:disabled{opacity:.5;cursor:not-allowed}
.rem-link svg{width:14px;height:14px}
.rem-folders{display:flex;min-width:0;flex-direction:column;gap:6px}
.rem-folder-list{overflow:hidden;border:1px solid var(--rem-border);border-radius:var(--dsw-radius-sm)}
.rem-folder-row{display:flex;min-height:48px;min-width:0;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--rem-border)}
.rem-folder-row:first-child{border-top:0}
.rem-folder-row>svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-folder-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size)}
.rem-folder-name.break{white-space:normal;word-break:break-all}
.rem-primary-badge{display:inline-flex;height:28px;flex-shrink:0;align-items:center;border:1px solid var(--rem-border);border-radius:var(--dsw-radius-sm);padding:0 8px;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-folder-add{display:flex;min-height:48px;width:100%;align-items:center;gap:8px;border:0;border-top:1px solid var(--rem-border);background:transparent;padding:8px 12px;font:inherit;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg);text-align:left;cursor:pointer}
.rem-folder-add:hover{background:var(--rem-surface-hover)}
.rem-folder-add:disabled{cursor:not-allowed;opacity:.5;background:transparent}
.rem-folder-add:focus-visible,.rem-folder-list:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.rem-folder-add svg{width:16px;height:16px;flex-shrink:0;color:var(--rem-fg-subtle)}
.rem-folder-remove{flex:none}
.rem-folder-empty{display:flex;min-height:128px;width:100%;flex-direction:column;align-items:center;justify-content:center;gap:8px;border:1px dashed var(--rem-border);border-radius:var(--dsw-radius-sm);background:transparent;padding:20px 16px;font:inherit;color:var(--rem-fg);text-align:center;cursor:pointer}
.rem-folder-empty:hover{border-color:var(--rem-border-hover)}
.rem-folder-empty:disabled{opacity:.6;cursor:default}
.rem-folder-empty-icon{display:flex;width:36px;height:36px;align-items:center;justify-content:center;border-radius:999px;background:var(--rem-surface);color:var(--rem-fg-subtle)}
.rem-folder-empty-icon svg{width:16px;height:16px}
.rem-folder-empty-title{font-weight:500}
.rem-folder-empty-hint{font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg-subtle)}
.rem-create-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;border-top:0;padding-top:0}
.rem-create-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-create-error{margin:0;font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-danger)}
.rem-dialog.rem-trust{position:relative;top:auto;left:auto;transform:none;width:100%;max-width:28rem;gap:16px;padding:22px 24px 24px}
.rem-trust-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:500;line-height:var(--dsw-font-base-16-line-height);color:var(--rem-fg)}
.rem-trust-meta{display:grid;min-width:0;gap:8px}
.rem-trust-device{margin:0;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-trust-list{margin:0;max-height:12rem;overflow-y:auto;padding-left:20px;font-family:var(--rem-mono);font-size:var(--dsw-font-xxs-12-font-size);color:var(--rem-fg)}
.rem-trust-path{word-break:break-all}
.rem-trust-desc{margin:0;font-size:var(--dsw-font-s-14-font-size);color:var(--rem-fg-subtle)}
.rem-trust-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.rem-trust-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-folder-modal{display:flex;height:24rem;min-height:0;flex-direction:column;gap:0}
.rem-folder-modal .rem-browser{flex:1;height:auto;min-height:0}
.rem-folder-modal .rem-browser-list{flex:1;min-height:6rem;max-height:16rem}
.rem-folder-foot{display:flex;flex-shrink:0;justify-content:flex-end;gap:8px;margin-top:12px}
.rem-folder-foot .rem-btn{height:40px;padding:0 20px;border-radius:var(--dsw-radius-sm)}
@media (max-width:640px){.rem-folder-modal .rem-browser-actions{width:100%}.rem-folder-modal .rem-browser-actions .rem-btn{flex:1}}
.rem-spin{animation:rem-spin 1s linear infinite}
[data-dsh-ssh-row]{gap:8px!important}
[data-dsh-ssh-row] .dsh-ssh-chevron{display:none!important}
[data-dsh-ssh-row] .dsh-ssh-native-actions{display:none!important}
[data-dsh-ssh-row] .dsh-ssh-project-text{display:flex!important;flex-direction:row!important;align-items:baseline!important;gap:8px!important;min-width:0;overflow:hidden}
[data-dsh-ssh-row] .dsh-ssh-row-title{min-width:0;flex:0 8 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}
[data-dsh-ssh-row] .dsh-ssh-device{max-width:96px;flex:0 1 auto;min-width:2.75em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-tertiary)}
[data-dsh-ssh-row] .dsh-ssh-status{flex:0 0 auto;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xs-13-line-height);white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
[data-dsh-ssh-row] .dsh-ssh-row-actions{display:inline-flex;flex:none;align-items:center;height:20px;gap:13px;opacity:0;pointer-events:none;transition:opacity .12s ease}
[data-dsh-ssh-row]:hover .dsh-ssh-row-actions,[data-dsh-ssh-row]:focus-within .dsh-ssh-row-actions{opacity:1;pointer-events:auto}
@media (hover:none){[data-dsh-ssh-row] .dsh-ssh-row-actions{opacity:1;pointer-events:auto}}
.dsh-ssh-row-btn{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px;padding:0;border:none;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
@media (hover:hover){.dsh-ssh-row-btn:hover{color:var(--dsw-alias-label-primary)}}
[data-dsh-ssh-row] .dsh-ssh-row-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.dsh-ssh-row-btn svg{width:14px;height:14px}
.dsh-ssh-files{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;container-type:inline-size;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.dsh-ssh-files-tree{flex:1 1 auto;min-height:0;overflow:auto;padding:6px 6px 12px}
.dsh-ssh-files-queue{flex:0 0 auto;max-height:45%;overflow:auto;padding:6px 6px 12px;border-top:1px solid var(--dsw-alias-border-l1)}
.dsh-ssh-files-row{display:flex;align-items:center;gap:6px;width:100%;height:30px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font:inherit;line-height:var(--dsw-font-xs-13-line-height);text-align:left;white-space:nowrap;overflow:hidden;cursor:pointer}
@media (hover:hover){.dsh-ssh-files-row:hover:not([aria-current]){background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-ssh-files-row[aria-current]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.dsh-ssh-files-caret{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-ssh-files-caret svg{transition:transform .12s ease}
.dsh-ssh-files-row[aria-expanded="true"] .dsh-ssh-files-caret svg{transform:rotate(90deg)}
.dsh-ssh-files-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex:none;color:var(--dsw-alias-label-tertiary)}
.dsh-ssh-files-name{overflow:hidden;text-overflow:ellipsis}
.dsh-ssh-files-note{margin:0;padding:8px;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.dsh-ssh-files-failed{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:4px 0}
.dsh-ssh-files-retry{align-self:flex-start;margin:0 8px 4px;padding:2px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer}
@media (hover:hover){.dsh-ssh-files-retry:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dsh-ssh-file-preview{display:flex;flex-direction:column;height:100%;min-width:0;min-height:0;overflow:hidden;container-type:inline-size}
.dsh-ssh-file-code{flex:1;min-height:0;margin:0;padding:10px 12px;overflow:auto;font-family:var(--rem-mono);font-size:var(--dsw-font-markdown-code-block-font-size);line-height:var(--dsw-font-markdown-code-block-line-height);white-space:pre;tab-size:2}`

    function ensureCss() {
      let style = document.getElementById('dsh-ssh-remote-css')
      if (!style) {
        style = document.createElement('style')
        style.id = 'dsh-ssh-remote-css'
        document.head.appendChild(style)
      }
      const sheet = CSS_PARTS.length > 0 ? `${CSS}\n${CSS_PARTS.join('\n')}` : CSS
      if (style.textContent !== sheet) style.textContent = sheet
    }

    const BASE_CSS = `.rem-primitive-danger{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-primary-foreground)}
.rem-primitive-danger:hover:not(:disabled){background:var(--dsw-alias-state-error-primary)}
.rem-primitive-danger:active:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 92%,var(--dsw-alias-label-primary))}
.rem-primitive-modal{max-height:calc(100vh - 48px)}
.rem-primitive-modal-wide{width:min(760px,100%)}
.rem-primitive-modal-content{min-height:0;overflow-y:auto;overflow-x:hidden}
.rem-primitive-modal .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-primitive-modal .rem-btn-icon{width:28px;height:28px;padding:0;border-radius:var(--dsw-radius-sm)}
.rem-primitive-modal .rem-btn-icon svg{width:14px;height:14px}
.rem-dialog{border:0;border-radius:var(--dsw-radius-panel)}
.rem-dialog.rem-modal{width:min(380px,calc(100vw - 2rem));max-width:min(380px,calc(100vw - 2rem));max-height:calc(100vh - 48px);padding:0 0 24px}
.rem-dialog.rem-modal.wide{width:min(760px,calc(100vw - 2rem));max-width:min(760px,calc(100vw - 2rem))}
.rem-dialog.rem-modal .rem-body{padding:0;gap:0}
.rem-dialog.rem-modal .rem-head{margin:0;padding:22px 14px 0 24px;gap:0}
.rem-dialog.rem-modal .rem-head-top{gap:8px}
.rem-dialog.rem-modal .rem-head-actions .rem-btn-icon{width:28px;height:28px;border-radius:var(--dsw-radius-sm)}
.rem-dialog.rem-modal .rem-modal-body{margin-top:20px;padding:0 24px}
.rem-dialog.rem-modal .rem-modal-foot{margin-top:20px;border-top:0;padding:0 24px}
.rem-dialog.rem-modal .rem-modal-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-overlay>.rem-dialog{top:50%;transform:translate(-50%,-50%)}
.rem-dialog .rem-body{padding:0 24px 20px}
.rem-dialog .rem-head{margin:0 -24px 20px;padding:22px 14px 12px 24px;gap:4px}
.rem-dialog .rem-head-top{gap:8px}
.rem-dialog .rem-title-row{gap:8px}
.rem-form-foot,.rem-connect-foot{margin-top:20px;border-top:0;padding-top:0}
.rem-form-foot .rem-btn,.rem-connect-foot .rem-btn{height:36px;padding:0 14px;border-radius:var(--dsw-radius-md);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.rem-diag-check-state{text-transform:none;letter-spacing:normal}
.rem-ui :where(:focus-visible){outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.rem-ui .sshR-fieldInput:focus-visible{outline:none}
.sshR-fieldInput{width:100%}
.sshR-inline>.sshR-fieldInput{flex:1 1 12rem;width:auto;min-width:0}
.rem-tag{display:inline-flex;align-items:center;border-radius:999px;padding:1px 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:17px;font-weight:500;white-space:nowrap;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary)}
.rem-tag[data-tone=outline]{border:0.5px solid var(--dsw-alias-border-l4);background:transparent;color:var(--dsw-alias-label-tertiary)}
.rem-tag[data-tone=solid]{background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-layer-3)}
.rem-tag[data-tone=quiet]{background:transparent;color:var(--dsw-alias-label-tertiary)}
.rem-tag[data-tone=success]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent);color:var(--dsw-alias-state-success-primary)}
.rem-tag[data-tone=info]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-state-business-primary)}
.rem-tag[data-tone=warning]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent);color:var(--dsw-alias-state-warn-primary)}
.rem-tag[data-tone=danger]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent);color:var(--dsw-alias-state-error-primary)}
.rem-state-dot{display:inline-flex;flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-idle-primary)}
.rem-state-dot[data-state=done]{background:var(--dsw-alias-state-success-primary)}
.rem-state-dot[data-state=warning]{background:var(--dsw-alias-state-warn-primary)}
.rem-state-dot[data-state=ongoing]{background:var(--dsw-alias-state-business-primary)}
.rem-state-dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}
.rem-path-label{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}
.rem-kbd-keys{display:inline-flex;align-items:center;gap:4px}
.rem-kbd-keys kbd{display:inline-flex;min-width:18px;height:18px;align-items:center;justify-content:center;border-radius:var(--dsw-radius-xs);border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);padding:0 3px;font-family:inherit;font-size:var(--dsw-font-xxxs-11-font-size);line-height:1;color:var(--dsw-alias-label-tertiary)}
.rem-pillchip{display:inline-flex;height:24px;align-items:center;gap:4px;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l3);background:transparent;padding:0 10px;font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary);cursor:pointer}
.rem-pillchip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rem-pillchip[data-active=true]{background:var(--dsw-alias-bg-layer-1);border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.rem-seg-tabs{display:flex;width:fit-content;max-width:100%;gap:2px;padding:4px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
.rem-seg-tab{display:inline-flex;min-height:28px;align-items:center;justify-content:center;padding:0 16px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:500;white-space:nowrap;cursor:pointer}
.rem-seg-tab[aria-selected=true]{background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-soft);color:var(--dsw-alias-label-primary)}
.rem-disclosure{display:flex;min-width:0;flex-direction:column;border-radius:var(--dsw-radius-sm)}
.rem-disclosure-head{display:flex;min-height:24px;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:0 4px;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);text-align:left;cursor:pointer}
.rem-disclosure-head:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.rem-disclosure-title{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rem-disclosure-body{padding:4px 4px 4px 28px}
.sshR-copy-fail{position:fixed;right:16px;bottom:16px;z-index:70;box-sizing:border-box;max-width:min(360px,calc(100vw - 32px));padding:10px 14px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-page{display:flex;flex-direction:column;min-width:0;gap:16px}
.sshR-stack{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-row{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-section{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);padding:12px}
.sshR-section-head{display:flex;align-items:center;gap:8px;min-width:0;margin:0 0 8px}
.sshR-section-head>h2,.sshR-section-head>h3,.sshR-section-head>h4,.sshR-section-head>strong{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-section-head>.sshR-row,.sshR-section-head>.sshR-stack{margin-left:auto}
.sshR-muted{color:var(--dsw-alias-label-secondary)}
.sshR-caption{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-mono{font-family:var(--rem-mono)}
.sshR-truncate{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-scroll{min-height:0;overflow-y:auto;overflow-x:hidden;padding-bottom:12px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent}
.sshR-scroll::-webkit-scrollbar{width:8px;height:8px}
.sshR-scroll::-webkit-scrollbar-track{background:transparent}
.sshR-scroll::-webkit-scrollbar-thumb{border-radius:999px;background:var(--dsw-alias-scrollbar-bg-l2)}
.sshR-scroll::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2)}
.sshR-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.sshR-error-row{display:flex;min-width:0;align-items:flex-start;gap:8px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);padding:8px 10px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-error-icon{flex:none;margin-top:2px;color:var(--dsw-alias-state-error-primary)}
.sshR-error-text{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.sshR-error-detail{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary);word-break:break-word}
.sshR-error-actions{display:flex;flex:none;align-items:center;gap:4px}
.rem-primitive-invalid{border-color:var(--dsw-alias-state-error-primary)!important}
.rem-primitive-icon-btn{width:28px;height:28px;padding:0}
.rem-spin[data-state=ongoing]{animation:none}
.sshR-radio{display:inline-flex;align-items:center;gap:8px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);cursor:pointer}
.sshR-radio input{margin:0;width:14px;height:14px;accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.sshR-radio input:disabled{cursor:not-allowed}
.sshR-radio:has(input:disabled){cursor:not-allowed;color:var(--dsw-alias-label-tertiary)}
.sshR-textarea{box-sizing:border-box;display:block;width:100%;min-height:72px;resize:vertical;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);padding:6px 8px;font-family:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);outline:none}
.sshR-textarea:focus{border-color:var(--dsw-alias-state-business-primary)}
.sshR-textarea::placeholder{color:var(--dsw-alias-label-dimmed)}
.sshR-textarea.rem-primitive-invalid{border-color:var(--dsw-alias-state-error-primary)}
.sshR-path-copy-wrap{display:inline-flex;min-width:0;max-width:100%;align-items:center;gap:2px}
.sshR-path-copy{display:inline-flex;flex:none;width:20px;height:20px;align-items:center;justify-content:center;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sshR-path-copy:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-menu{display:flex;min-width:168px;flex-direction:column;gap:2px;padding:4px;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill);box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.sshR-menu-item{display:flex;min-width:0;align-items:center;gap:8px;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);text-align:left;cursor:pointer;white-space:nowrap}
.sshR-menu-item:hover:not(:disabled),.sshR-menu-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-menu-item:disabled{cursor:not-allowed;opacity:.45}
.sshR-menu-item[data-danger=true]{color:var(--dsw-alias-state-error-primary)}
.sshR-menu-item[data-danger=true]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.sshR-menu-sep{height:0.5px;margin:4px 0;background:var(--dsw-alias-border-l2)}
.sshR-select{position:relative;display:flex;min-width:0;flex-direction:column}
.sshR-select-trigger{display:flex;box-sizing:border-box;width:100%;height:32px;min-width:0;align-items:center;gap:8px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);padding:0 8px;font-family:inherit;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-primary);text-align:left;cursor:pointer}
.sshR-select-trigger:hover:not(:disabled){border-color:var(--dsw-alias-border-l3)}
.sshR-select-trigger[aria-expanded=true]{border-color:var(--dsw-alias-state-business-primary)}
.sshR-select-trigger:disabled{cursor:not-allowed;opacity:.5}
.sshR-select-value{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-select-placeholder{color:var(--dsw-alias-label-dimmed)}
.sshR-select-trigger>svg{flex:none;width:14px;height:14px;margin-left:auto;color:var(--dsw-alias-label-tertiary)}
.sshR-select-popup{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:9;max-height:18rem;overflow-y:auto}
.sshR-select-popup[hidden]{display:none}
.sshR-empty{display:flex;min-width:0;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:24px 16px;text-align:center}
.sshR-empty-icon{display:flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-dimmed)}
.sshR-empty-title{font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:500;color:var(--dsw-alias-label-secondary)}
.sshR-empty-hint{max-width:22rem;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-empty-actions{display:flex;gap:8px;margin-top:4px}
.sshR-menu-item.active,.sshR-menu-item[aria-selected=true]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}
.sshR-menu-item>svg{flex:none;width:14px;height:14px;color:var(--dsw-alias-label-secondary)}
.rem-pwd{position:relative;display:flex;min-width:0;align-items:center}
.rem-pwd>.sshR-fieldInput{width:100%;padding-right:34px}
.rem-pwd>.rem-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%)}
.rem-modal-subtitle{margin:4px 0 0;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);color:var(--dsw-alias-label-secondary)}
.rem-primitive-modal-medium{width:min(560px,100%)}
.rem-dialog.rem-modal.medium{width:min(560px,calc(100vw - 2rem));max-width:min(560px,calc(100vw - 2rem))}
.rem-primitive-modal:has(.rem-fields),.rem-primitive-modal:has(.rem-grid-host){width:min(640px,calc(100vw - 2rem))}
.rem-dialog.rem-modal:has(.rem-fields),.rem-dialog.rem-modal:has(.rem-grid-host){width:min(640px,calc(100vw - 2rem));max-width:min(640px,calc(100vw - 2rem))}
.sshR-btn.primary{height:32px;padding:0 12px}
.dsh-ssh-files :where(button,a,[tabindex]):focus-visible,
.dsh-ssh-file-preview :where(button,a,input,select,textarea,[tabindex]):focus-visible,
[data-dsh-ssh-row] :where(button,a,[tabindex]):focus-visible,
.sshR-terminal :where(button,a,[tabindex]):focus-visible,
.sshR-quick-overlay :where(button,a,input,[tabindex]):focus-visible,
.sshR-dialog-overlay :where(button,a,input,select,textarea,[tabindex]):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.rem-dialog:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
@media (prefers-reduced-motion:reduce){
  .rem-ui,.rem-ui *,.rem-ui *::before,.rem-ui *::after,
  .rem-overlay,.rem-overlay *,
  .rem-body,.rem-body *,
  .sshR-panel,.sshR-panel *,
  .sshR-panel-root,.sshR-panel-root *,
  .sshR-quick-overlay,.sshR-quick-overlay *,
  .sshR-dialog-overlay,.sshR-dialog-overlay *,
  .sshR-terminal,.sshR-terminal *,
  .dsh-ssh-files,.dsh-ssh-files *,
  .dsh-ssh-file-preview,.dsh-ssh-file-preview *,
  [data-dsh-ssh-row],[data-dsh-ssh-row] *,
  .sshR-import-row,.sshR-known-row,.sshR-ports-rule,.sshR-ports-portrow,
  .rem-pill,.rem-pill *,.rem-spin{animation:none!important;transition:none!important}
}`
    addCss(BASE_CSS, 'design-base')
    addCss(String.raw`.sshR-panel-root{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;color:var(--dsw-alias-label-primary);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.sshR-panel-root[data-surface="settings"]{height:auto;min-height:0;max-width:880px;margin:0 auto}
.sshR-panel-main{position:relative;display:flex;flex-direction:column;flex:1 1 auto;min-width:0;min-height:0}
.sshR-panel-surface{display:block;min-width:0;padding:4px 0 16px}
.sshR-panel-page{display:flex;flex-direction:column;min-width:0;min-height:0;height:100%;container-type:inline-size}
.sshR-panel-head{flex:0 0 auto;display:flex;flex-direction:column;gap:2px;padding:8px 12px 6px}
.sshR-panel-head-row{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-panel-title{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap}
.sshR-panel-head-count{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-panel-head-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto}
.sshR-panel-spacer{flex:1 1 auto;min-width:0}
.sshR-panel-body{flex:1 1 auto;min-height:0;overflow:auto;padding:2px 8px 8px}
.sshR-panel-flash{position:absolute;left:50%;bottom:44px;transform:translateX(-50%);z-index:5;max-width:min(340px,calc(100% - 24px));padding:6px 10px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-3);box-shadow:var(--dsw-elevation-panel);color:var(--dsw-alias-label-primary);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-panel-root :where(button,input:not(.sshR-fieldInput),select,textarea,[tabindex]):focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-panel-toolbar{display:flex;align-items:center;gap:6px;padding:2px 4px 8px}
.sshR-panel-search{position:relative;display:flex;align-items:center;flex:1 1 auto;min-width:0;gap:2px}
.sshR-panel-search .sshR-input,.sshR-panel-search .sshR-fieldInput input,.sshR-panel-search input{flex:1 1 auto;min-width:0}
.sshR-panel-search-icon{display:inline-flex;align-items:center;justify-content:center;width:24px;flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-search-input{padding-left:4px}
.sshR-panel-sort{flex:0 0 auto;width:max-content;min-width:108px;max-width:min(200px,50%)}
.sshR-panel-loading{display:flex;align-items:center;justify-content:center;gap:8px;padding:24px 12px;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-loading-text{font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-panel-empty-wrap{display:flex;flex-direction:column;gap:12px;padding:8px 4px}
.sshR-panel-attention{display:flex;flex-direction:column;gap:4px;margin:2px 4px 8px;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sshR-panel-attention-head{display:flex;align-items:center;gap:6px}
.sshR-panel-attention-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-secondary)}
.sshR-panel-attention-count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size)}
.sshR-panel-attention-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.sshR-panel-attention-item{display:flex;align-items:center;gap:6px;min-width:0;border-radius:var(--dsw-radius-sm)}
.sshR-panel-attention-dot{flex:0 0 auto}
.sshR-panel-attention-main{display:flex;flex-direction:column;align-items:flex-start;gap:1px;flex:1 1 auto;min-width:0;padding:4px 2px;border:0;background:transparent;color:inherit;text-align:left;cursor:pointer;font:inherit;border-radius:var(--dsw-radius-xs)}
.sshR-panel-attention-main:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-attention-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xs-13-font-size);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-panel-attention-reason{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-panel-attention-action{flex:0 0 auto;display:inline-flex;align-items:center;padding-right:2px}
.sshR-panel-attention-more{align-self:flex-start;margin:2px 0 0 2px}
.sshR-panel-linkbtn{display:inline-flex;align-items:center;min-height:28px;padding:0 6px;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer;border-radius:var(--dsw-radius-sm);transition:background-color 130ms ease}
.sshR-panel-linkbtn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-linkbtn:active{background:var(--dsw-alias-interactive-bg-active)}
.sshR-panel-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0 0 4px;list-style:none}
.sshR-panel-li{display:block;min-width:0}
.sshR-panel-row{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 28px;grid-template-areas:"top menu" "addr menu" "meta menu";column-gap:6px;row-gap:2px;align-items:start;min-height:56px;padding:8px 8px 8px 10px;border:1px solid transparent;border-radius:var(--dsw-radius-md);cursor:pointer;transition:background-color 130ms ease,border-color 130ms ease}
.sshR-panel-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-row:active{background:var(--dsw-alias-interactive-bg-active)}
.sshR-panel-row.is-selected{border-color:var(--dsw-alias-border-l3);background:var(--dsw-alias-interactive-bg-active)}
.sshR-panel-row-top{grid-area:top;display:flex;align-items:center;gap:6px;min-width:0}
.sshR-panel-row-addr{grid-area:addr;display:flex;align-items:baseline;gap:6px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-panel-row-meta{grid-area:meta;display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 10px;min-width:0;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size);line-height:1.5}
.sshR-panel-name{min-width:0;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-s-14-font-size);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-panel-default-tag{flex:0 0 auto}
.sshR-panel-state{display:inline-flex;align-items:center;gap:3px;flex:0 1 auto;min-width:0;margin-left:auto;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-panel-state-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-panel-state-time{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-routes{flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}
.sshR-panel-field{display:inline-flex;align-items:baseline;gap:3px}
.sshR-panel-field-label{color:var(--dsw-alias-label-dimmed)}
.sshR-panel-field-value{color:var(--dsw-alias-label-secondary)}
.sshR-panel-row-menu{grid-area:menu;display:flex;align-items:flex-start;justify-content:flex-end;min-width:28px}
.sshR-panel-row-menu button{min-width:28px;min-height:28px}
@container (min-width:360px){
.sshR-panel-row{grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"top menu" "addr menu" "meta meta";row-gap:2px;min-height:48px;padding:6px 8px 6px 10px}
.sshR-panel-row-top .sshR-panel-state{margin-left:0}
.sshR-panel-row-addr{font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-panel-row-meta{flex-wrap:nowrap;overflow:hidden}
.sshR-panel-row-meta .sshR-panel-field{min-width:0;overflow:hidden;white-space:nowrap}
.sshR-panel-row-meta .sshR-panel-field-value{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-panel-row-menu{grid-area:auto;grid-row:1/-1;grid-column:2;align-self:start}
}
.sshR-panel-root :where([data-tone="success"]){color:var(--dsw-alias-state-success-primary)}
.sshR-panel-root :where([data-tone="warn"]){color:var(--dsw-alias-state-warn-primary)}
.sshR-panel-root :where([data-tone="error"]){color:var(--dsw-alias-state-error-primary)}
.sshR-panel-root :where([data-tone="progress"]){color:var(--dsw-alias-state-business-primary)}
.sshR-panel-root :where([data-tone="idle"]),.sshR-panel-root :where([data-tone="neutral"]){color:var(--dsw-alias-label-tertiary)}
.sshR-panel-state :where([data-tone="success"]){color:var(--dsw-alias-state-success-primary)}
.sshR-panel-bottom{flex:0 0 auto;display:flex;align-items:center;gap:4px;min-height:36px;padding:4px 10px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
.sshR-panel-footer-btn{display:inline-flex;align-items:center;gap:4px;min-height:28px;padding:0 6px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);cursor:pointer;border-radius:var(--dsw-radius-sm);transition:background-color 130ms ease}
.sshR-panel-footer-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-panel-footer-btn:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.sshR-panel-prefs{display:flex;flex-direction:column;gap:2px;margin:12px 4px 0;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1)}
.sshR-panel-prefs-title{margin:0 0 2px;font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:600;color:var(--dsw-alias-label-secondary)}
.sshR-panel-pref{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:6px 0}
.sshR-panel-pref-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.sshR-panel-pref-desc{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-panel-form{display:flex;flex-direction:column;gap:12px;min-width:0}
.sshR-panel-form-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.sshR-panel-form-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;min-width:0}
.sshR-panel-form-grid-port{grid-template-columns:minmax(0,1fr) 6rem}
.sshR-panel-modal-desc{margin:0 0 4px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-panel-detail-body{flex:1 1 auto;min-height:0;overflow:auto;padding:2px 8px 16px}
.sshR-panel-backrow{flex:0 0 auto;display:flex;align-items:center;padding:2px 8px 0}
.sshR-panel-device{display:flex;flex-direction:column;gap:12px;padding:8px 4px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-panel-device-row{display:flex;min-width:0;flex-wrap:wrap;align-items:center;gap:8px}
.sshR-panel-device-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;width:16px;height:16px}
.sshR-panel-device-name{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;font-weight:500}
.sshR-panel-device-main{display:flex;flex-direction:column;gap:2px;min-width:0}
.sshR-panel-device-line{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;min-width:0;color:var(--dsw-alias-label-secondary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-panel-device-actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.sshR-panel-device-actions button{min-height:28px}
.sshR-panel-anchor{position:relative;padding:2px 0;border-radius:var(--dsw-radius-md);scroll-margin-top:8px}
.sshR-panel-anchor[data-target="true"]{animation:sshR-panel-highlight 600ms ease-out}
@keyframes sshR-panel-highlight{from{background-color:var(--dsw-alias-interactive-bg-active)}to{background-color:transparent}}
.sshR-panel-anchor-title{margin:0;padding:8px 4px 2px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-secondary)}
.sshR-panel-anchor-stack{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-panel-section{display:flex;flex-direction:column;gap:4px;padding:6px 4px;min-width:0}
.sshR-panel-placeholder{display:flex;align-items:center;gap:6px;margin:4px;padding:8px;border:1px dashed var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-panel-project-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.sshR-panel-project{display:flex;align-items:center;gap:2px;min-width:0;border-radius:var(--dsw-radius-md);transition:background-color 130ms ease}
.sshR-panel-project:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-project-main{display:flex;flex-direction:column;align-items:flex-start;gap:1px;flex:1 1 auto;min-width:0;padding:6px 4px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;border-radius:var(--dsw-radius-sm)}
.sshR-panel-project-name{display:flex;align-items:center;gap:4px;min-width:0;max-width:100%;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-panel-project-path{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-panel-project-meta{display:flex;align-items:baseline;flex-wrap:wrap;gap:2px 8px;max-width:100%;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size);line-height:1.5}
.sshR-panel-project-actions{display:flex;align-items:center;gap:0;flex:0 0 auto;opacity:.55;transition:opacity 130ms ease}
.sshR-panel-project:hover .sshR-panel-project-actions,.sshR-panel-project:focus-within .sshR-panel-project-actions{opacity:1}
.sshR-panel-project-actions button{min-width:28px;min-height:28px}
.sshR-panel-logs-wrap{margin-top:2px;min-width:0}
.sshR-panel-disclosure{display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1)}
.sshR-panel-disclosure-head{display:flex;align-items:center;gap:6px;width:100%;min-height:32px;padding:4px 8px;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;text-align:left;cursor:pointer;border-radius:var(--dsw-radius-md);transition:background-color 130ms ease}
.sshR-panel-disclosure-head:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-panel-disclosure-title{flex:1 1 auto;min-width:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600}
.sshR-panel-disclosure-count{flex:0 0 auto;padding:0 4px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size)}
.sshR-panel-disclosure-body{display:flex;flex-direction:column;gap:4px;min-width:0;padding:2px 8px 8px}
.sshR-panel-log-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none;max-height:180px;overflow:auto}
.sshR-panel-log{display:flex;align-items:baseline;gap:6px;min-width:0;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:1.5;color:var(--dsw-alias-label-secondary)}
.sshR-panel-log[data-tone="error"]{color:var(--dsw-alias-state-error-primary)}
.sshR-panel-log[data-tone="warn"]{color:var(--dsw-alias-state-warn-primary)}
.sshR-panel-log-time{flex:0 0 auto;color:var(--dsw-alias-label-dimmed)}
.sshR-panel-log-text{min-width:0;overflow-wrap:anywhere}
.sshR-panel-danger{margin-top:8px;padding:0}
.sshR-panel-danger .sshR-panel-disclosure{border-color:var(--dsw-alias-border-l2)}
.sshR-panel-danger-body{display:flex;flex-direction:column;gap:8px;padding:8px}
.sshR-panel-danger-desc{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-panel-danger-actions{display:flex;align-items:center;gap:6px}
@media (prefers-reduced-motion:reduce){
.sshR-panel-row,.sshR-panel-project,.sshR-panel-linkbtn,.sshR-panel-footer-btn,.sshR-panel-project-actions,.sshR-panel-disclosure-head{transition:none}
.sshR-panel-anchor[data-target="true"]{animation:none}
}`, 'sshR-panel')
    // ── vendored terminal stylesheet ───────────────────────────────────────
    // `npm run build:client` replaces the placeholder below with the contents of
    // node_modules/@xterm/xterm/css/xterm.css. String.raw keeps the CSS text
    // byte-for-byte (the build itself escapes backticks/`${` if a future version
    // ever contains them). The sheet only styles the `.xterm*` widget tree, which
    // is why this part is exempt from the plugin class/colour audits; the
    // plugin's own rules live in the other 3x-styles-* parts.
    // vendored @xterm/xterm@5.5.0 (css/xterm.css) -- MIT, see THIRD_PARTY_NOTICES.md
    const VENDOR_CSS = String.raw`/**
 * Copyright (c) 2014 The xterm.js authors. All rights reserved.
 * Copyright (c) 2012-2013, Christopher Jeffrey (MIT License)
 * https://github.com/chjj/term.js
 * @license MIT
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 *
 * Originally forked from (with the author's permission):
 *   Fabrice Bellard's javascript vt100 for jslinux:
 *   http://bellard.org/jslinux/
 *   Copyright (c) 2011 Fabrice Bellard
 *   The original design remains. The terminal itself
 *   has been extended to include xterm CSI codes, among
 *   other features.
 */

/**
 *  Default styles for xterm.js
 */

.xterm {
    cursor: text;
    position: relative;
    user-select: none;
    -ms-user-select: none;
    -webkit-user-select: none;
}

.xterm.focus,
.xterm:focus {
    outline: none;
}

.xterm .xterm-helpers {
    position: absolute;
    top: 0;
    /**
     * The z-index of the helpers must be higher than the canvases in order for
     * IMEs to appear on top.
     */
    z-index: 5;
}

.xterm .xterm-helper-textarea {
    padding: 0;
    border: 0;
    margin: 0;
    /* Move textarea out of the screen to the far left, so that the cursor is not visible */
    position: absolute;
    opacity: 0;
    left: -9999em;
    top: 0;
    width: 0;
    height: 0;
    z-index: -5;
    /** Prevent wrapping so the IME appears against the textarea at the correct position */
    white-space: nowrap;
    overflow: hidden;
    resize: none;
}

.xterm .composition-view {
    /* TODO: Composition position got messed up somewhere */
    background: #000;
    color: #FFF;
    display: none;
    position: absolute;
    white-space: nowrap;
    z-index: 1;
}

.xterm .composition-view.active {
    display: block;
}

.xterm .xterm-viewport {
    /* On OS X this is required in order for the scroll bar to appear fully opaque */
    background-color: #000;
    overflow-y: scroll;
    cursor: default;
    position: absolute;
    right: 0;
    left: 0;
    top: 0;
    bottom: 0;
}

.xterm .xterm-screen {
    position: relative;
}

.xterm .xterm-screen canvas {
    position: absolute;
    left: 0;
    top: 0;
}

.xterm .xterm-scroll-area {
    visibility: hidden;
}

.xterm-char-measure-element {
    display: inline-block;
    visibility: hidden;
    position: absolute;
    top: 0;
    left: -9999em;
    line-height: normal;
}

.xterm.enable-mouse-events {
    /* When mouse events are enabled (eg. tmux), revert to the standard pointer cursor */
    cursor: default;
}

.xterm.xterm-cursor-pointer,
.xterm .xterm-cursor-pointer {
    cursor: pointer;
}

.xterm.column-select.focus {
    /* Column selection mode */
    cursor: crosshair;
}

.xterm .xterm-accessibility:not(.debug),
.xterm .xterm-message {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    right: 0;
    z-index: 10;
    color: transparent;
    pointer-events: none;
}

.xterm .xterm-accessibility-tree:not(.debug) *::selection {
  color: transparent;
}

.xterm .xterm-accessibility-tree {
  user-select: text;
  white-space: pre;
}

.xterm .live-region {
    position: absolute;
    left: -9999px;
    width: 1px;
    height: 1px;
    overflow: hidden;
}

.xterm-dim {
    /* Dim should not apply to background, so the opacity of the foreground color is applied
     * explicitly in the generated class and reset to 1 here */
    opacity: 1 !important;
}

.xterm-underline-1 { text-decoration: underline; }
.xterm-underline-2 { text-decoration: double underline; }
.xterm-underline-3 { text-decoration: wavy underline; }
.xterm-underline-4 { text-decoration: dotted underline; }
.xterm-underline-5 { text-decoration: dashed underline; }

.xterm-overline {
    text-decoration: overline;
}

.xterm-overline.xterm-underline-1 { text-decoration: overline underline; }
.xterm-overline.xterm-underline-2 { text-decoration: overline double underline; }
.xterm-overline.xterm-underline-3 { text-decoration: overline wavy underline; }
.xterm-overline.xterm-underline-4 { text-decoration: overline dotted underline; }
.xterm-overline.xterm-underline-5 { text-decoration: overline dashed underline; }

.xterm-strikethrough {
    text-decoration: line-through;
}

.xterm-screen .xterm-decoration-container .xterm-decoration {
	z-index: 6;
	position: absolute;
}

.xterm-screen .xterm-decoration-container .xterm-decoration.xterm-decoration-top-layer {
	z-index: 7;
}

.xterm-decoration-overview-ruler {
    z-index: 8;
    position: absolute;
    top: 0;
    right: 0;
    pointer-events: none;
}

.xterm-decoration-top {
    z-index: 2;
    position: relative;
}
`
    // `addCss` is declared by 30-styles.js, which the bundle evaluates before
    // this part. The typeof guard only matters for a hot-swapped bundle that lost
    // that part: it must not throw while loading.
    typeof addCss === 'function' && addCss(VENDOR_CSS)
    const TERMINAL_CSS = `.sshR-terminal{display:flex;height:100%;min-height:0;flex-direction:column;background:var(--dsw-alias-bg-base)}
.sshR-terminal-body{box-sizing:content-box;flex:1;min-height:0;padding:8px;overflow:hidden}
.sshR-terminal-body .xterm{height:100%}
.sshR-terminal-status{display:flex;flex:none;min-height:24px;align-items:center;gap:8px;padding:0 8px;border-top:1px solid var(--dsw-alias-border-l1);font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}
.sshR-terminal-status-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-terminal-status-actions{display:flex;flex:none;align-items:center;gap:6px;margin-left:auto}
.sshR-terminal-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-terminal-menu{position:fixed;z-index:1200}
.sshR-terminal-body .xterm-viewport{scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar{width:8px;height:8px}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar-track{background:transparent}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar-thumb{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-scrollbar-bg-l2)}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2)}`
    addCss(TERMINAL_CSS, 'sshR-terminal')
    const DEVICE_OPS_CSS = String.raw`.sshR-health-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}
.sshR-health-card{display:flex;flex-direction:column;gap:2px;min-width:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2)}
.sshR-health-label{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sshR-health-value{font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sshR-health-caption{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sshR-health-card[data-tone="warn"] .sshR-health-value{color:var(--dsw-alias-state-warn-primary)}
.sshR-health-card[data-tone="error"] .sshR-health-value{color:var(--dsw-alias-state-error-primary)}
.sshR-health-spark{display:block;width:100%;height:20px;margin-top:2px;overflow:visible}
.sshR-health-spark-line{fill:none;stroke:var(--dsw-alias-state-business-primary);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}
.sshR-health-spark-line[data-tone="warn"]{stroke:var(--dsw-alias-state-warn-primary)}
.sshR-health-spark-line[data-tone="error"]{stroke:var(--dsw-alias-state-error-primary)}
.sshR-health-stale{display:inline-flex;align-items:center;gap:4px;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-state-warn-label)}
.sshR-health-stale-note{margin:8px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-state-warn-label);word-break:break-word}
.sshR-device-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px 12px}
.sshR-device-field{display:flex;flex-direction:column;gap:2px;min-width:0}
.sshR-device-label{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-device-value{min-width:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-device-progress{display:flex;align-items:center;gap:8px;min-width:0;margin-top:8px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-device-progress-text{flex:0 0 auto;color:var(--dsw-alias-label-secondary)}
.sshR-device-progress-line{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-tertiary)}
.sshR-device-route-list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);overflow:hidden}
.sshR-device-route{display:flex;align-items:flex-start;gap:8px;min-width:0;padding:8px 10px;border-top:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);transition:background 120ms ease}
.sshR-device-route:first-child{border-top:0}
.sshR-device-route:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-device-route[data-current="true"]{background:var(--dsw-alias-interactive-bg-active)}
.sshR-device-route-main{display:flex;flex:1 1 auto;flex-direction:column;gap:2px;min-width:0}
.sshR-device-route-name{font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-device-route-addr{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-device-route-meta{display:flex;flex-wrap:wrap;gap:2px 8px;min-width:0;color:var(--dsw-alias-label-tertiary)}
.sshR-device-route-fail{color:var(--dsw-alias-state-warn-label)}
.sshR-device-route-actions{display:flex;flex:0 0 auto;align-items:center;gap:4px}
.sshR-device-notice{display:flex;align-items:center;gap:8px;min-width:0;margin-top:8px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-device-notice-text{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary)}
.sshR-device-note{margin:8px 0 0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-device-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px 12px;margin-bottom:8px}
.sshR-device-dialog-text{margin:0 0 4px;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-secondary);word-break:break-word}
@media (prefers-reduced-motion:reduce){
.sshR-device-route{transition:none}
}`
    addCss(DEVICE_OPS_CSS, 'sshR-device-ops')
    const PORTS_CSS = `.sshR-ports{min-width:0}
.sshR-ports-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-ports-note{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-ports-rule{display:flex;flex-wrap:wrap;align-items:flex-start;gap:8px 12px;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:10px 12px;transition:border-color .12s ease}
.sshR-ports-rule:hover{border-color:var(--dsw-alias-border-l4)}
.sshR-ports-rule[data-state=error]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent)}
.sshR-ports-main{display:flex;flex:1 1 15rem;min-width:0;flex-direction:column;gap:6px}
.sshR-ports-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.sshR-ports-desc{min-width:0;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-ports-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;min-width:0}
.sshR-ports-state{display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:100%}
.sshR-ports-state-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-ports-state[data-tone=success] .sshR-ports-state-text{color:var(--dsw-alias-state-success-primary)}
.sshR-ports-state[data-tone=warn] .sshR-ports-state-text{color:var(--dsw-alias-state-warn-primary)}
.sshR-ports-state[data-tone=error] .sshR-ports-state-text{color:var(--dsw-alias-state-error-primary)}
.sshR-ports-meta .sshR-check{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-ports-meta .sshR-check input{width:14px;height:14px}
.sshR-ports-actions{display:flex;flex:none;align-items:center;gap:4px;margin-left:auto}
.sshR-ports-morewrap{position:relative;display:inline-flex}
.sshR-ports-morewrap>.sshR-menu{position:absolute;top:calc(100% + 4px);right:0;z-index:20}
.sshR-ports-rule-error{flex:1 1 100%;margin-top:2px}
.sshR-ports-toast{display:flex;align-items:center;gap:6px;min-width:0;border-radius:var(--dsw-radius-md);padding:6px 10px;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 10%,transparent);color:var(--dsw-alias-label-primary)}
.sshR-ports-toast[data-tone=warn]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 12%,transparent)}
.sshR-ports-toast[data-tone=success]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.sshR-ports-toast[data-tone=error]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.sshR-ports-toast>svg{flex:none;width:14px;height:14px}
.sshR-ports-loading{display:flex;align-items:center;gap:8px;padding:8px 0;color:var(--dsw-alias-label-secondary)}
.rem-primitive-modal.sshR-ports-dialog{width:min(480px,100%)}
.sshR-ports-form{display:flex;flex-direction:column;gap:12px;min-width:0}
.sshR-ports-form .sshR-field{margin-bottom:0}
.sshR-ports-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;min-width:0}
.sshR-ports-tabs{width:100%}
.sshR-ports-tabs .rem-seg-tabs{display:flex;width:100%}
.sshR-ports-tabs .rem-seg-tab{flex:1}
.sshR-ports-pickrow{display:flex;justify-content:flex-start;margin-top:4px}
.rem-modal-foot>.sshR-row{width:100%;justify-content:flex-end}
.sshR-ports-portpick{display:flex;flex-direction:column;gap:6px;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);padding:8px}
.sshR-ports-picktitle{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-ports-portlist{max-height:180px;padding:0}
.sshR-ports-portrow{display:flex;width:100%;align-items:center;gap:8px;min-width:0;border:0;border-bottom:1px solid var(--dsw-alias-border-l2);background:transparent;padding:6px 8px;text-align:left;font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary);cursor:pointer;transition:background-color .12s ease}
.sshR-ports-portrow:last-child{border-bottom:0}
.sshR-ports-portrow:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-ports-portrow:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.sshR-ports-portnum{flex:none;min-width:3.5em;font-family:var(--dsw-font-markdown-code-block-font-family);font-variant-numeric:tabular-nums}
.sshR-ports-portproc{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font-size:var(--dsw-font-xxs-12-font-size)}
.sshR-ports-portaddr{flex:none;color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxs-12-font-size)}
@media (max-width:560px){
  .sshR-ports-actions{margin-left:0;width:100%;justify-content:flex-end}
  .sshR-ports-grid{grid-template-columns:1fr}
  .sshR-ports-desc{white-space:normal;overflow-wrap:anywhere}
}
@container (max-width:560px){
  .sshR-ports-actions{margin-left:0;width:100%;justify-content:flex-end}
  .sshR-ports-grid{grid-template-columns:1fr}
  .sshR-ports-desc{white-space:normal;overflow-wrap:anywhere}
}`
    addCss(PORTS_CSS, 'sshR-ports')
Object.assign(DICT.zh, {
'common.copy': '复制',
'common.copied': '已复制',
'common.retry': '重试',
'common.justNow': '刚刚',
'common.minutesAgo': '{count} 分钟前',
'common.hoursAgo': '{count} 小时前',
'common.daysAgo': '{count} 天前',
'common.monthsAgo': '{count} 个月前',
'common.yearsAgo': '{count} 年前',
'common.copyFailed': '复制失败，请手动选中文本复制',
'common.uptimeDays': '{count}天',
'common.uptimeHours': '{count}小时',
'common.uptimeMinutes': '{count}分',
'common.uptimeSeconds': '{count}秒'
})
Object.assign(DICT.en, {
'common.copy': 'Copy',
'common.copied': 'Copied',
'common.retry': 'Retry',
'common.justNow': 'Just now',
'common.minutesAgo': '{count} min ago',
'common.hoursAgo': '{count} hr ago',
'common.daysAgo': '{count} d ago',
'common.monthsAgo': '{count} mo ago',
'common.yearsAgo': '{count} yr ago',
'common.copyFailed': 'Copy failed — select the text and copy it manually',
'common.uptimeDays': '{count}d',
'common.uptimeHours': '{count}h',
'common.uptimeMinutes': '{count}m',
'common.uptimeSeconds': '{count}s'
})
function loadDshPrimitives(load) {
try {
const ui = load('@deepseek-ai/dsh-client-ui-primitives')
if (!ui || ui.Button == null || ui.Input == null || ui.Modal == null) return null
return ui
} catch (error) {
return null
}
}
const DshUI = loadDshPrimitives(require)
const hasDshPrimitives = DshUI !== null
exports.hasDshPrimitives = hasDshPrimitives
if (!hasDshPrimitives) {
try {
console.warn('[dsh-ssh] DSH UI primitives unavailable; using token-styled fallback controls')
} catch (error) {
}
}
function joinClasses(names) {
return names.filter(Boolean).join(' ') || undefined
}
const drawIcon = typeof Icon === 'function' ? Icon : null
const DSH_ICON_NAMES = {
alert: 'IconWarningOutlineRegular',
box: 'IconArchiveOutlineRegular',
check: 'IconCheckOutlineRegular',
chevronDown: 'IconChevronDownOutlineRegular',
chevronLeft: 'IconChevronLeftOutlineRegular',
chevronRight: 'IconChevronRightOutlineRegular',
chevronUp: 'IconChevronUpOutlineRegular',
cloud: 'IconGlobeOutlineRegular',
copy: 'IconCopyOutlineRegular',
edit: 'IconEditOutlineRegular',
eye: 'IconEyeOutlineRegular',
eyeOff: 'IconEyeOffOutlineRegular',
files: 'IconFolderOpenOutlineRegular',
folder: 'IconFolderCloseRegular',
folderPlus: 'IconProjectAddOutlineRegular',
gitBranch: 'IconBranchOutlineRegular',
info: 'IconInfoOutlineRegular',
loader: 'IconLoadingOutlineRegular',
more: 'IconEllipsisOutlineRegular',
new: 'IconNewChatOutlineRegular',
pin: 'IconPinOutlineRegular',
plus: 'IconPlusOutlineRegular',
rotate: 'IconRefreshOutlineRegular',
search: 'IconSearchOutlineRegular',
trash: 'IconTrashOutlineRegular',
x: 'IconCloseOutlineRegular'
}
const ROW_ACTION_GLYPHS = {
terminal: 'IconCodeOutlineRegular',
files: 'IconFolderOpenOutlineRegular',
new: 'IconNewChatOutlineRegular'
}
const ROW_ACTION_ICON_PATHS = {
terminal: [
'M6.27612 1.5L4.52612 14.5',
'M11.4739 1.5L9.72388 14.5',
'M2.39868 5.5H14.0681',
'M1.93188 10.5H13.6013'
],
files: [
'M12.3994 13.5986H2.04956C1.49728 13.5986 1.04956 13.1509 1.04956 12.5986V3.40137C1.04956 2.84908 1.49728 2.40137 2.04956 2.40137H4.76632C5.01016 2.40137 5.24561 2.49046 5.42836 2.6519L6.94088 3.98799C7.12364 4.14943 7.35908 4.23852 7.60293 4.23852H12.3994C12.9517 4.23852 13.3994 4.68624 13.3994 5.23852V7.16991',
'M2.55911 7.93683C2.67584 7.49906 3.07229 7.19446 3.52536 7.19446H13.6491C14.3061 7.19446 14.7846 7.81725 14.6153 8.45209L13.4411 12.856C13.3244 13.2938 12.9279 13.5984 12.4748 13.5984H2.35113C1.69411 13.5984 1.21562 12.9756 1.38489 12.3407L2.55911 7.93683Z'
],
new: [
'M2.37091 11.2501C1.58745 9.89288 1.32067 8.29835 1.61969 6.76006C1.91872 5.22177 2.76342 3.8433 3.99826 2.87846C5.2331 1.91362 6.77494 1.42737 8.33988 1.50925C9.90482 1.59113 11.3875 2.23562 12.5149 3.32406C13.6425 4.41269 14.3387 5.87206 14.4754 7.4334C14.612 8.99474 14.18 10.5529 13.2587 11.8209C12.3375 13.0888 10.9891 13.9813 9.46194 14.3337C8.18691 14.628 6.85895 14.5294 5.64989 14.0605C5.1712 13.8748 4.76962 13.4932 4.26534 13.3967C3.67413 13.2835 2.95257 13.5598 2.03794 14.3337',
'M8 5V11',
'M5 8H11'
]
}
Icon = function Icon(props) {
const exported = DSH_ICON_NAMES[props.name]
if (exported && DshUI && typeof DshUI[exported] === 'function') {
return h(DshUI[exported], { size: props.size || 14, className: props.className })
}
return drawIcon ? drawIcon(props) : null
}
function iconSymbolFromName(exported) {
const base = exported.replace(/^Icon/u, '').replace(/(?:Regular|Medium)$/u, '')
.replace(/([a-z0-9])([A-Z])/gu, '$1-$2').replace(/([A-Z])([A-Z][a-z])/gu, '$1-$2')
.toLowerCase()
return `dsw-icon-${base}-regular`
}
const rowActionSymbolCache = new Map()
function rowActionSymbol(exported) {
if (rowActionSymbolCache.has(exported)) return rowActionSymbolCache.get(exported)
let symbol = null
if (DshUI && typeof DshUI[exported] === 'function') {
try {
const element = DshUI[exported]({ size: 14 })
const id = element && element.props && element.props['data-icon']
if (typeof id === 'string' && id) symbol = id
} catch (error) {
}
}
const resolved = symbol || iconSymbolFromName(exported)
rowActionSymbolCache.set(exported, resolved)
return resolved
}
function rowActionIcon(name) {
const exported = ROW_ACTION_GLYPHS[name]
const paths = ROW_ACTION_ICON_PATHS[name]
if (!exported || !paths) return null
return { symbol: rowActionSymbol(exported), paths }
}
const legacySpinner = typeof Spinner === 'function' ? Spinner : null
Spinner = function Spinner(props) {
if (DshUI && typeof DshUI.StateDot === 'function') {
return h(DshUI.StateDot, { state: 'ongoing', size: props.size || 14, className: props.className })
}
if (legacySpinner) return legacySpinner(props)
return null
}
const BTN_VARIANTS = {
default: 'primary',
primary: 'primary',
danger: 'primary',
outline: 'outline',
ghost: 'ghost',
toolbar: 'toolbar'
}
function Btn(props) {
const kind = props.kind || 'default'
const size = props.size || 'md'
const visualSize = size === 'icon' ? 'sm' : (size === 'sm' ? 'sm' : 'md')
const className = joinClasses([
kind === 'danger' ? 'rem-primitive-danger' : null,
size === 'icon' ? 'rem-primitive-icon-btn' : null,
props.className
])
const common = {
type: props.type || 'button',
disabled: Boolean(props.disabled) || Boolean(props.loading),
title: props.title || undefined,
'aria-label': props['aria-label'] || undefined,
'aria-busy': props.loading ? 'true' : undefined,
autoFocus: props.autoFocus ? true : undefined,
onClick: props.onClick
}
const passthrough = {
'data-testid': props['data-testid'],
'aria-pressed': props['aria-pressed'],
'aria-expanded': props['aria-expanded'],
'aria-controls': props['aria-controls'],
'aria-describedby': props['aria-describedby'],
'aria-haspopup': props['aria-haspopup'],
name: props.name,
value: props.value
}
if (DshUI && DshUI.Button != null) {
return h(DshUI.Button, {
...common,
...passthrough,
variant: BTN_VARIANTS[kind] || 'outline',
size: visualSize,
className,
icon: props.loading ? h(Spinner, { size: 14 }) : props.icon
}, props.children)
}
const fallbackKind = kind === 'default' || kind === 'primary' ? 'primary' : (kind === 'danger' ? 'danger' : (kind === 'toolbar' ? 'ghost' : kind))
return h('button', {
...common,
...passthrough,
className: joinClasses(['sshR-btn', fallbackKind, props.className])
}, props.children)
}
function IconBtn(props) {
const label = props['aria-label'] || props.title || ''
const icon = props.icon || (props.name ? h(Icon, { name: props.name, size: props.size || 14 }) : null)
const passthrough = {
'data-testid': props['data-testid'],
'aria-pressed': props['aria-pressed'],
'aria-expanded': props['aria-expanded'],
'aria-controls': props['aria-controls'],
'aria-haspopup': props['aria-haspopup']
}
if (DshUI && DshUI.Button != null) {
return h(DshUI.Button, {
type: 'button',
variant: props.kind === 'danger' ? 'primary' : 'toolbar',
size: 'sm',
className: joinClasses([props.kind === 'danger' ? 'rem-primitive-danger' : null, 'rem-primitive-icon-btn', props.className]),
icon,
disabled: Boolean(props.disabled),
title: props.title || label || undefined,
'aria-label': label || undefined,
...passthrough,
onClick: props.onClick
})
}
return h('button', {
type: 'button',
className: joinClasses(['sshR-btn', 'ghost', 'rem-primitive-icon-btn', props.className]),
disabled: Boolean(props.disabled),
title: props.title || label || undefined,
'aria-label': label || undefined,
...passthrough,
onClick: props.onClick
}, icon)
}
function Field(props) {
const generatedRef = useRef(null)
const labelRef = useRef(null)
if (generatedRef.current === null) generatedRef.current = `sshR-field-${Math.random().toString(36).slice(2, 10)}`
if (labelRef.current === null) labelRef.current = `${generatedRef.current}-label`
const rawChildren = Array.isArray(props.children) ? props.children : [props.children]
const firstIndex = rawChildren.findIndex((child) => child && typeof child === 'object' && child.props)
const first = firstIndex >= 0 ? rawChildren[firstIndex] : null
const fieldId = props.htmlFor || (first && first.props.id) || generatedRef.current
const labelId = labelRef.current
const hintId = props.hint ? `${fieldId}-hint` : null
const enhance = (child, isFirst) => {
if (!isFirst || !child || typeof child !== 'object' || !child.props) return child
const type = child.type
if (typeof type === 'symbol') return child
const plain = type === 'input' || type === 'select' || type === 'textarea'
const next = { ...child.props }
if (!next.id) next.id = fieldId
if (hintId && !next['aria-describedby']) next['aria-describedby'] = hintId
if (!plain && props.label && !next['aria-labelledby']) next['aria-labelledby'] = labelId
const invalid = props.invalid == null ? next.invalid : props.invalid
if (invalid != null && next['aria-invalid'] == null) next['aria-invalid'] = invalid ? 'true' : 'false'
return h(type, next)
}
const enhanced = rawChildren.map((child, index) => enhance(child, index === firstIndex))
return h('div', { className: 'sshR-field', style: props.style },
props.label ? h('label', { htmlFor: fieldId, id: labelId }, props.label) : null,
Array.isArray(props.children) ? enhanced : enhanced[0],
props.hint ? h('p', { id: hintId, className: joinClasses(['sshR-hint', props.hintClassName]) }, props.hint) : null
)
}
function Input(props) {
const invalid = Boolean(props.invalid)
const onChange = props.onChange
? (event) => props.onChange(event.target.value)
: undefined
const className = joinClasses([invalid ? 'rem-primitive-invalid' : null, props.className])
const passthrough = {
title: props.title,
'aria-label': props['aria-label'] || props.label,
'aria-labelledby': props['aria-labelledby'],
'aria-describedby': props['aria-describedby'],
'aria-invalid': invalid ? 'true' : props['aria-invalid'],
'data-testid': props['data-testid'],
onBlur: props.onBlur,
onFocus: props.onFocus,
onKeyUp: props.onKeyUp
}
if (DshUI && DshUI.Input != null) {
return h(DshUI.Input, {
...passthrough,
type: props.type || 'text',
value: props.value ?? '',
placeholder: props.placeholder || undefined,
disabled: Boolean(props.disabled),
readOnly: Boolean(props.readOnly),
autoFocus: Boolean(props.autoFocus),
autoComplete: props.autoComplete || 'off',
spellCheck: false,
autoCapitalize: props.autoCapitalize || 'off',
inputMode: props.inputMode,
maxLength: props.maxLength,
name: props.name,
id: props.id,
className: joinClasses(['sshR-fieldInput', className]),
onKeyDown: props.onKeyDown,
onChange
})
}
return h('input', {
...passthrough,
type: props.type || 'text',
className: joinClasses(['sshR-input', invalid ? 'rem-primitive-invalid' : null, props.className]),
value: props.value ?? '',
placeholder: props.placeholder || undefined,
disabled: Boolean(props.disabled),
readOnly: Boolean(props.readOnly),
autoFocus: Boolean(props.autoFocus),
autoComplete: props.autoComplete || 'off',
spellCheck: false,
autoCapitalize: props.autoCapitalize || 'off',
inputMode: props.inputMode,
maxLength: props.maxLength,
name: props.name,
id: props.id,
onKeyDown: props.onKeyDown,
onChange
})
}
function PasswordInput(props) {
const [shown, setShown] = useState(false)
const toggle = () => setShown((value) => !value)
const field = h(Input, {
type: shown ? 'text' : 'password',
value: props.value,
placeholder: props.placeholder,
invalid: props.invalid,
disabled: props.disabled,
autoFocus: props.autoFocus,
autoComplete: props.autoComplete || 'current-password',
name: props.name,
id: props.id,
onKeyDown: props.onKeyDown,
onChange: props.onChange
})
return h('div', { className: 'rem-pwd' },
field,
h('button', {
type: 'button',
className: 'rem-eye',
title: shown ? t('z.hidePassword') : t('z.showPassword'),
'aria-label': shown ? t('z.hidePassword') : t('z.showPassword'),
'aria-pressed': shown ? 'true' : 'false',
disabled: Boolean(props.disabled),
onClick: toggle
}, h(Icon, { name: shown ? 'eyeOff' : 'eye', size: 14 }))
)
}
function Textarea(props) {
return h('textarea', {
className: joinClasses(['sshR-textarea', props.invalid ? 'rem-primitive-invalid' : null, props.className]),
value: props.value ?? '',
placeholder: props.placeholder || undefined,
rows: props.rows || 3,
disabled: Boolean(props.disabled),
readOnly: Boolean(props.readOnly),
autoFocus: Boolean(props.autoFocus),
spellCheck: false,
maxLength: props.maxLength,
name: props.name,
id: props.id,
onKeyDown: props.onKeyDown,
onChange: props.onChange ? (event) => props.onChange(event.target.value) : undefined
})
}
function clampFallbackPopup(anchorRect, popupRect, viewport) {
const margin = 8
const style = {}
if (!anchorRect || !popupRect || !viewport) return style
const viewWidth = Number(viewport.width) || 0
const viewHeight = Number(viewport.height) || 0
const popupLeft = Number(popupRect.left) || 0
const popupRight = Number(popupRect.right) || 0
const popupBottom = Number(popupRect.bottom) || 0
const popupHeight = Number(popupRect.height) || 0
let shift = 0
if (viewWidth > 0 && popupRight > viewWidth - margin) shift = viewWidth - margin - popupRight
if (shift < 0 && popupLeft + shift < margin) shift = margin - popupLeft
if (shift !== 0) {
style.left = `${Math.round(shift)}px`
style.right = 'auto'
}
if (viewHeight > 0 && popupHeight > 0 && popupBottom > viewHeight - margin) {
const aboveTop = (Number(anchorRect.top) || 0) - popupHeight - 6
if (aboveTop >= margin) {
style.top = 'auto'
style.bottom = 'calc(100% + 6px)'
} else {
style.top = `${Math.round(viewHeight - margin - popupHeight - (Number(anchorRect.top) || 0))}px`
}
}
return style
}
function Select(props) {
const options = Array.isArray(props.options) ? props.options : []
const [open, setOpen] = useState(false)
const [activeIndex, setActiveIndex] = useState(-1)
const [popupStyle, setPopupStyle] = useState(null)
const wrapRef = useRef(null)
const popupRef = useRef(null)
const selectedIndex = options.findIndex((option) => option.value === props.value)
const current = selectedIndex >= 0 ? options[selectedIndex] : null
const disabled = Boolean(props.disabled)
const menuAvailable = DshUI && typeof DshUI.Menu === 'function'
useEffect(() => {
if (!open || menuAvailable) return undefined
const onOutside = (event) => {
if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
}
document.addEventListener('mousedown', onOutside, true)
return () => document.removeEventListener('mousedown', onOutside, true)
}, [open, menuAvailable])
useEffect(() => {
if (menuAvailable) return undefined
if (!open) {
setPopupStyle((previous) => (previous ? null : previous))
return undefined
}
const wrap = wrapRef.current
const popup = popupRef.current
if (!wrap || !popup || typeof window === 'undefined') return undefined
if (typeof wrap.getBoundingClientRect !== 'function' || typeof popup.getBoundingClientRect !== 'function') return undefined
setPopupStyle(clampFallbackPopup(wrap.getBoundingClientRect(), popup.getBoundingClientRect(), {
width: window.innerWidth,
height: window.innerHeight
}))
return undefined
}, [open, menuAvailable])
const choose = (value) => {
setOpen(false)
if (value !== props.value && props.onChange) props.onChange(value)
}
const move = (step) => {
if (options.length === 0) return
let next = activeIndex
for (let count = 0; count < options.length; count += 1) {
next = (next + step + options.length) % options.length
if (!options[next].disabled) break
}
setActiveIndex(next)
}
const onTriggerKeyDown = (event) => {
if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
event.preventDefault()
if (!open) {
setOpen(true)
setActiveIndex(selectedIndex >= 0 ? selectedIndex : -1)
move(event.key === 'ArrowDown' ? 1 : -1)
return
}
move(event.key === 'ArrowDown' ? 1 : -1)
return
}
if (event.key === 'Escape' && open) {
event.preventDefault()
setOpen(false)
return
}
if (event.key === 'Enter' && open) {
event.preventDefault()
const option = options[activeIndex]
if (option && !option.disabled) choose(option.value)
return
}
if (event.key === 'Tab') setOpen(false)
}
const trigger = h('button', {
type: 'button',
className: 'sshR-select-trigger',
disabled,
title: props.title || undefined,
'aria-label': props.label || props['aria-label'] || undefined,
'aria-haspopup': menuAvailable ? 'menu' : 'listbox',
'aria-expanded': open ? 'true' : 'false',
onClick: () => { if (!disabled) setOpen((value) => !value) },
onKeyDown: menuAvailable ? undefined : onTriggerKeyDown
},
h('span', { className: joinClasses(['sshR-select-value', current ? null : 'sshR-select-placeholder']) },
current ? current.label : (props.placeholder || '')),
h(Icon, { name: 'chevronDown', size: 14 })
)
if (menuAvailable) {
return h(DshUI.Menu, {
className: joinClasses(['sshR-select', props.className]),
open,
anchor: trigger,
items: options.map((option) => ({
id: String(option.value),
label: option.label,
disabled: option.disabled,
icon: option.icon
})),
selectedId: current ? String(current.value) : undefined,
selection: 'check',
autoFocus: true,
portal: true,
minWidthFromAnchor: true,
align: 'start',
side: 'bottom',
onSelect: (id) => {
const option = options.find((entry) => String(entry.value) === id)
if (option) choose(option.value)
else setOpen(false)
},
onClose: () => setOpen(false)
})
}
if (props.children && options.length === 0) {
return h('select', {
className: joinClasses(['sshR-select', props.className]),
value: props.value,
disabled,
style: props.style,
onChange: props.onChange ? (event) => props.onChange(event.target.value) : undefined
}, props.children)
}
return h('div', { ref: wrapRef, className: joinClasses(['sshR-select', props.className]) },
trigger,
open ? h('div', { ref: popupRef, className: 'sshR-select-popup sshR-menu', style: popupStyle || undefined, role: 'listbox', 'aria-label': props.label || props['aria-label'] },
options.map((option, index) => h('button', {
key: String(option.value),
type: 'button',
role: 'option',
className: joinClasses(['sshR-menu-item', index === activeIndex ? 'active' : null]),
'aria-selected': option.value === props.value ? 'true' : 'false',
disabled: Boolean(option.disabled),
onMouseDown: (event) => event.preventDefault(),
onClick: () => choose(option.value),
onMouseEnter: () => setActiveIndex(index)
},
option.icon || null,
h('span', { className: 'sshR-truncate' }, option.label),
option.value === props.value ? h(Icon, { name: 'check', size: 14 }) : null
))
) : null
)
}
function Check(props) {
const label = props.label ?? props.children
const onChange = props.onChange || (() => {})
if (DshUI && typeof DshUI.Checkbox === 'function' && typeof label === 'string') {
return h(DshUI.Checkbox, {
checked: Boolean(props.checked),
disabled: Boolean(props.disabled),
title: props.title || undefined,
className: props.className,
label,
onChange: (next) => onChange(next)
})
}
return h('label', { className: joinClasses(['sshR-check', props.className]) },
h('input', {
type: 'checkbox',
checked: Boolean(props.checked),
disabled: Boolean(props.disabled),
onChange: (event) => onChange(event.target.checked)
}),
label ? h('span', null, label) : null
)
}
function Switch(props) {
const label = props.label ?? props.children
const onChange = props.onChange || (() => {})
if (DshUI && typeof DshUI.Switch === 'function' && typeof label === 'string') {
return h(DshUI.Switch, {
checked: Boolean(props.checked),
disabled: Boolean(props.disabled),
title: props.title || undefined,
className: props.className,
label,
onChange: (next) => onChange(next)
})
}
return Check({ ...props, checked: props.checked, label, onChange })
}
function Radio(props) {
return h('label', { className: joinClasses(['sshR-radio', props.className]) },
h('input', {
type: 'radio',
name: props.name,
value: props.value,
checked: Boolean(props.checked),
disabled: Boolean(props.disabled),
onChange: (event) => { if (props.onChange) props.onChange(event.target.checked) }
}),
props.label ?? props.children
)
}
function HostPicker(props) {
const selected = (host) => host.id === props.value || host.name === props.value
return h('div', {
className: 'sshR-hostPick',
role: 'group',
'aria-label': props.label || props['aria-label'] || undefined
}, (props.hosts || []).map((host) => h('button', {
key: host.id || host.name,
type: 'button',
className: joinClasses(['sshR-hostOption', selected(host) ? 'active' : null]),
'aria-pressed': selected(host) ? 'true' : 'false',
onClick: () => props.onChange ? props.onChange(host.id || host.name) : undefined
},
h('span', { className: 'sshR-hostName' }, host.name),
h('span', { className: 'sshR-hostAddr' }, `${host.username || host.user || ''}@${host.host}:${host.port || 22}`),
h('span', { className: 'sshR-hostMeta' }, hostAuthLabel(host))
)))
}
function ModalFallback(props) {
const cardRef = useRef(null)
const restoreRef = useRef(null)
const wasOpenRef = useRef(false)
const open = props.open !== false
if (open && !wasOpenRef.current) {
restoreRef.current = typeof document === 'undefined' ? null : document.activeElement
}
wasOpenRef.current = open
useEffect(() => {
if (!open) return undefined
const card = cardRef.current
if (card && typeof card.querySelector === 'function') {
const marked = card.querySelector('[autofocus]') || card.querySelector('[data-autofocus="true"]')
const active = typeof document === 'undefined' ? null : document.activeElement
const inside = Boolean(active && typeof card.contains === 'function' && card.contains(active))
if (marked && typeof marked.focus === 'function') {
marked.focus()
} else if (!inside) {
const fallbackTarget = card.querySelector('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[href],[tabindex]')
const target = fallbackTarget || card
if (target && typeof target.focus === 'function') target.focus()
}
}
return () => {
const previous = restoreRef.current
restoreRef.current = null
if (previous && typeof previous.focus === 'function' && previous.isConnected !== false) previous.focus()
}
}, [open])
useEffect(() => {
const onKey = (event) => {
if (event.key === 'Escape' && props.onClose) {
if (typeof event.preventDefault === 'function') event.preventDefault()
props.onClose()
return
}
if (event.key !== 'Tab') return
const card = cardRef.current
if (!card || typeof card.querySelectorAll !== 'function') return
const focusables = [...card.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
if (focusables.length === 0) {
if (typeof event.preventDefault === 'function') event.preventDefault()
if (typeof card.focus === 'function') card.focus()
return
}
const first = focusables[0]
const last = focusables[focusables.length - 1]
const active = typeof document === 'undefined' ? null : document.activeElement
const inside = Boolean(active && typeof card.contains === 'function' && card.contains(active))
if (!inside) {
if (typeof event.preventDefault === 'function') event.preventDefault()
;(event.shiftKey ? last : first).focus()
return
}
if (!event.shiftKey && active === last) {
if (typeof event.preventDefault === 'function') event.preventDefault()
first.focus()
} else if (event.shiftKey && active === first) {
if (typeof event.preventDefault === 'function') event.preventDefault()
last.focus()
}
}
window.addEventListener('keydown', onKey)
return () => window.removeEventListener('keydown', onKey)
}, [props.onClose])
if (props.open === false) return null
const title = props.title == null ? '' : String(props.title)
return h('div', {
className: 'rem-ui rem-overlay',
onMouseDown: (event) => {
if (event.target === event.currentTarget && props.onClose) props.onClose()
}
},
h('div', {
ref: cardRef,
className: joinClasses(['rem-dialog', 'rem-modal', props.wide ? 'wide' : null]),
role: 'dialog',
'aria-modal': 'true',
'aria-label': title,
tabIndex: -1,
style: props.width ? { width: `min(${props.width}px, calc(100vw - 2rem))`, maxWidth: `min(${props.width}px, calc(100vw - 2rem))` } : undefined
},
h('div', { className: 'rem-body' },
h('div', { className: 'rem-head' },
h('div', { className: 'rem-head-top' },
h('div', { className: 'rem-head-titles' },
h('h2', { className: 'rem-title' }, title),
props.subtitle ? h('p', { className: 'rem-modal-subtitle' }, props.subtitle) : null
),
h('div', { className: 'rem-head-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost rem-btn-icon',
title: t('common.close'),
'aria-label': t('common.close'),
onClick: props.onClose
}, h(Icon, { name: 'x', size: 12 }))
)
)
),
props.children ? h('div', { className: 'rem-modal-body' }, props.children) : null,
props.footer ? h('div', { className: 'rem-modal-foot' }, props.footer) : null
)
)
)
}
function Modal(props) {
const open = props.open !== false
const title = props.title == null ? '' : String(props.title)
const width = Number(props.width) || 0
const className = joinClasses([
'rem-ui',
'rem-primitive-modal',
props.wide || width >= 640 ? 'rem-primitive-modal-wide' : (width >= 440 ? 'rem-primitive-modal-medium' : null),
props.className
])
const onClose = props.onClose
if (DshUI && typeof DshUI.Modal === 'function') {
return h(DshUI.Modal, {
open,
title,
description: props.subtitle || undefined,
closeLabel: t('common.close'),
onClose: () => { if (onClose) onClose() },
className,
contentClassName: 'rem-primitive-modal-content',
footer: props.footer || undefined
}, props.children)
}
return h(ModalFallback, { ...props, open, title, wide: props.wide || width >= 640, onClose })
}
function Dialog(props) {
return h(Modal, props)
}
function Tag(props) {
const specTone = props.tone || 'neutral'
const tone = { neutral: 'neutral', success: 'success', warn: 'warning', error: 'danger', progress: 'info', brand: 'info' }[specTone] || 'neutral'
if (DshUI && typeof DshUI.Tag === 'function') {
return h(DshUI.Tag, { tone, className: props.className }, props.children)
}
return h('span', { className: joinClasses(['rem-tag', props.className]), 'data-tone': tone }, props.children)
}
const STATE_BY_TONE = {
neutral: 'idle',
idle: 'idle',
success: 'done',
done: 'done',
warn: 'warning',
warning: 'warning',
error: 'error',
danger: 'error',
progress: 'ongoing',
ongoing: 'ongoing'
}
function StateDot(props) {
let state = STATE_BY_TONE[props.tone || props.state] || 'done'
if (props.pulse && state === 'idle') state = 'ongoing'
if (DshUI && typeof DshUI.StateDot === 'function') {
return h(DshUI.StateDot, { state, size: props.size, appearance: props.appearance, className: props.className })
}
return h('span', {
className: joinClasses(['rem-state-dot', props.className]),
'data-state': state,
'data-tone': props.tone || undefined,
style: props.size ? { width: props.size, height: props.size } : undefined,
title: props.title || undefined,
'aria-hidden': 'true'
})
}
function PathLabel(props) {
const [copied, setCopied] = useState(false)
const base = DshUI && typeof DshUI.PathLabel === 'function'
? h(DshUI.PathLabel, { path: props.path, title: props.title || props.path, className: joinClasses([props.mono ? 'sshR-mono' : null, props.className]) })
: h('span', {
className: joinClasses(['rem-path-label', props.mono ? 'sshR-mono' : null, props.className]),
title: props.title || props.path
}, props.path)
if (!props.copy) return base
const onCopy = () => {
void copyText(props.path).then((ok) => {
if (!ok) return
setCopied(true)
window.setTimeout(() => setCopied(false), 1500)
})
}
return h('span', { className: 'sshR-path-copy-wrap' },
base,
h('button', {
type: 'button',
className: 'sshR-path-copy',
title: copied ? t('common.copied') : t('common.copy'),
'aria-label': copied ? t('common.copied') : t('common.copy'),
onClick: onCopy
}, h(Icon, { name: copied ? 'check' : 'copy', size: 12 }))
)
}
function DisclosureRow(props) {
if (DshUI && DshUI.DisclosureRow != null) {
return h(DshUI.DisclosureRow, { expandable: props.expandable !== false, ...props })
}
return h('div', { className: joinClasses(['rem-disclosure', props.className]) },
h('button', {
type: 'button',
className: 'rem-disclosure-head',
'aria-expanded': props.open ? 'true' : 'false',
onClick: props.onToggle
},
h(Icon, { name: props.open ? 'chevronDown' : 'chevronRight', size: 12 }),
props.icon || null,
h('span', { className: 'rem-disclosure-title' }, props.title)
),
props.open ? h('div', { className: 'rem-disclosure-body' }, props.children) : null
)
}
function SegmentedTabs(props) {
if (DshUI && typeof DshUI.SegmentedTabs === 'function') return h(DshUI.SegmentedTabs, props)
const items = props.items || []
const listRef = useRef(null)
const selectedIndex = items.findIndex((item) => item.value === props.value)
const onKeyDown = (event) => {
if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
if (items.length === 0) return
event.preventDefault()
const buttons = listRef.current && typeof listRef.current.querySelectorAll === 'function'
? [...listRef.current.querySelectorAll('button')]
: []
if (buttons.length === 0) return
const current = buttons.indexOf(typeof document === 'undefined' ? null : document.activeElement)
let next = 0
if (event.key === 'End') next = buttons.length - 1
else if (event.key === 'ArrowLeft') next = current <= 0 ? buttons.length - 1 : current - 1
else if (event.key === 'ArrowRight') next = (current + 1) % buttons.length
const target = buttons[next]
if (!target || target.disabled) return
if (typeof target.focus === 'function') target.focus()
const item = items[next]
if (item && item.value !== props.value && props.onChange) props.onChange(item.value)
}
return h('div', {
ref: listRef,
className: joinClasses(['rem-seg-tabs', props.className]),
role: 'tablist',
'aria-label': props.label,
onKeyDown
}, items.map((item, index) => h('button', {
key: item.value,
type: 'button',
role: 'tab',
className: 'rem-seg-tab',
'aria-selected': item.value === props.value ? 'true' : 'false',
'aria-controls': item.panelId || undefined,
tabIndex: item.value === props.value || (selectedIndex < 0 && index === 0) ? 0 : -1,
disabled: Boolean(item.disabled),
onClick: () => props.onChange ? props.onChange(item.value) : undefined
}, item.label)))
}
let segmentedUid = 0
function SegmentedControl(props) {
const idRef = useRef(null)
if (idRef.current === null) {
segmentedUid += 1
idRef.current = props.id || `sshR-seg-${segmentedUid}`
}
const options = props.options || []
if (props.group) {
return h('div', {
className: joinClasses(['rem-seg', props.className]),
role: 'group',
'aria-label': props.label || undefined
}, options.map((option) => h('button', {
key: option.value,
type: 'button',
title: option.title || undefined,
'data-testid': option['data-testid'] || undefined,
'aria-pressed': option.value === props.value ? 'true' : 'false',
disabled: Boolean(option.disabled) || Boolean(props.disabled),
onClick: () => { if (props.onChange) props.onChange(option.value) }
}, option.icon || null, option.label)))
}
if (DshUI && typeof DshUI.SegmentedControl === 'function') {
return h(DshUI.SegmentedControl, {
id: idRef.current,
value: props.value,
options,
onChange: (next) => { if (props.onChange) props.onChange(next) },
label: props.label || options.map((option) => option.label).join(' / ') || idRef.current,
disabled: Boolean(props.disabled),
className: props.className
})
}
const fallbackListRef = useRef(null)
const fallbackSelected = options.findIndex((option) => option.value === props.value)
const onFallbackKeyDown = (event) => {
if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
if (options.length === 0) return
event.preventDefault()
const buttons = fallbackListRef.current && typeof fallbackListRef.current.querySelectorAll === 'function'
? [...fallbackListRef.current.querySelectorAll('button')]
: []
if (buttons.length === 0) return
const current = buttons.indexOf(typeof document === 'undefined' ? null : document.activeElement)
let next = 0
if (event.key === 'End') next = buttons.length - 1
else if (event.key === 'ArrowLeft') next = current <= 0 ? buttons.length - 1 : current - 1
else if (event.key === 'ArrowRight') next = (current + 1) % buttons.length
const target = buttons[next]
if (!target || target.disabled) return
if (typeof target.focus === 'function') target.focus()
const option = options[next]
if (option && option.value !== props.value && props.onChange) props.onChange(option.value)
}
return h('div', {
ref: fallbackListRef,
className: joinClasses(['rem-seg-tabs', props.className]),
role: 'tablist',
'aria-label': props.label,
onKeyDown: onFallbackKeyDown
}, options.map((option, index) => h('button', {
key: option.value,
type: 'button',
role: 'tab',
className: 'rem-seg-tab',
title: option.title || undefined,
'aria-selected': option.value === props.value ? 'true' : 'false',
'aria-controls': option.panelId || undefined,
tabIndex: option.value === props.value || (fallbackSelected < 0 && index === 0) ? 0 : -1,
disabled: Boolean(option.disabled) || Boolean(props.disabled),
onClick: () => { if (props.onChange) props.onChange(option.value) }
}, option.label)))
}
function Pill(props) {
if (DshUI && typeof DshUI.Pill === 'function') return h(DshUI.Pill, props)
const className = joinClasses(['rem-pillchip', props.className])
if (!props.onClick) {
return h('span', { className, 'data-active': props.active ? 'true' : 'false' }, props.children)
}
return h('button', {
type: 'button',
className,
'data-active': props.active ? 'true' : 'false',
onClick: props.onClick,
title: props.title || undefined,
disabled: Boolean(props.disabled)
}, props.children)
}
function ShortcutKeys(props) {
if (DshUI && typeof DshUI.ShortcutKeys === 'function') return h(DshUI.ShortcutKeys, props)
const keys = props.keys || []
return h('span', { className: joinClasses(['rem-kbd-keys', props.className]) },
keys.map((key, index) => h('kbd', { key: index }, key)))
}
function Menu(props) {
const anchorNode = props.anchor && typeof props.anchor === 'object' && props.anchor.nodeType === 1 ? props.anchor : null
const open = props.open !== false
const items = Array.isArray(props.items) ? props.items : []
const hasNative = Boolean(DshUI && typeof DshUI.Menu === 'function')
const rootRef = useRef(null)
useEffect(() => {
if (hasNative || !open) return undefined
const onPointerDown = (event) => {
const root = rootRef.current
if (root && root.contains(event.target)) return
if (anchorNode && typeof anchorNode.contains === 'function' && anchorNode.contains(event.target)) return
if (props.onClose) props.onClose()
}
const onKeyDown = (event) => {
if (event.key !== 'Escape') return
event.preventDefault()
if (props.onClose) props.onClose()
if (anchorNode && typeof anchorNode.focus === 'function') anchorNode.focus()
}
document.addEventListener('pointerdown', onPointerDown, true)
document.addEventListener('keydown', onKeyDown)
return () => {
document.removeEventListener('pointerdown', onPointerDown, true)
document.removeEventListener('keydown', onKeyDown)
}
}, [hasNative, open, anchorNode, props.onClose])
useEffect(() => {
if (hasNative || !open || !rootRef.current) return undefined
const first = rootRef.current.querySelector('button:not(:disabled)')
if (first) first.focus()
return undefined
}, [hasNative, open])
if (hasNative) {
const common = {
open,
items,
selectedId: props.selectedId,
onSelect: props.onSelect,
onClose: props.onClose || (() => {}),
align: props.align === 'end' ? 'end' : 'start',
side: props.side === 'top' ? 'top' : 'bottom',
portal: true,
autoFocus: props.autoFocus !== false,
className: props.className,
listClassName: props.listClassName,
children: props.children,
footer: props.footer,
dense: props.dense,
compact: props.compact
}
if (anchorNode) {
const rect = anchorNode.getBoundingClientRect()
const x = common.align === 'end' ? rect.right : rect.left
const y = common.side === 'top' ? rect.top : rect.bottom
return h(DshUI.Menu, {
...common,
anchor: null,
anchorPoint: { x, y },
returnFocus: () => anchorNode
})
}
return h(DshUI.Menu, { ...common, anchor: props.anchor || null })
}
if (!open) return null
const body = props.children || items.map((item) => {
if (item.type === 'separator') return h('div', { key: item.id, className: 'sshR-menu-sep', role: 'separator' })
if (item.type === 'label') return h('div', { key: item.id, className: 'sshR-caption', role: 'presentation' }, item.label ?? item.text)
return h(MenuItem, {
key: item.id,
disabled: item.disabled,
danger: item.danger,
icon: item.icon,
onSelect: () => { if (props.onSelect) props.onSelect(item.id); if (props.onClose) props.onClose() }
}, item.label)
})
const onKeyDown = (event) => {
if (event.key === 'Tab') {
if (props.onClose) props.onClose()
return
}
if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
event.preventDefault()
const buttons = [...rootRef.current.querySelectorAll('button:not(:disabled)')]
if (buttons.length === 0) return
const current = buttons.indexOf(document.activeElement)
let next = 0
if (event.key === 'End') next = buttons.length - 1
else if (event.key === 'ArrowDown') next = (current + 1) % buttons.length
else if (event.key === 'ArrowUp') next = current <= 0 ? buttons.length - 1 : current - 1
buttons[next].focus()
}
const rect = anchorNode ? anchorNode.getBoundingClientRect() : null
const anchorStyle = rect ? {
position: 'fixed',
zIndex: 1100,
top: props.side === 'top' ? rect.top - 4 : rect.bottom + 4,
left: props.align === 'end' ? rect.right : rect.left,
transform: `translate(${props.align === 'end' ? '-100%' : '0'}, ${props.side === 'top' ? '-100%' : '0'})`
} : { position: 'relative' }
return h('div', {
ref: rootRef,
className: joinClasses(['sshR-menu', props.className]),
role: 'menu',
style: anchorStyle,
onKeyDown
}, body)
}
function MenuItem(props) {
if (DshUI && typeof DshUI.MenuItemButton === 'function') {
return h(DshUI.MenuItemButton, {
children: props.children,
icon: props.icon,
shortcut: props.shortcut,
current: props.current,
disabled: props.disabled,
disabledReason: props.disabledReason,
danger: props.danger,
separatorBefore: props.separatorBefore,
onSelect: props.onSelect || (() => {})
})
}
return h('button', {
type: 'button',
role: 'menuitem',
className: joinClasses(['sshR-menu-item', props.className]),
'data-danger': props.danger ? 'true' : undefined,
title: props.title || undefined,
disabled: Boolean(props.disabled),
onClick: props.onSelect
}, props.icon || null, h('span', { className: 'sshR-truncate' }, props.children))
}
function ScrollArea(props) {
const { className, children, ...rest } = props
return h('div', { ...rest, className: joinClasses(['sshR-scroll', className]) }, children)
}
function EmptyState(props) {
return h('div', { className: joinClasses(['sshR-empty', props.className]) },
props.icon ? h('span', { className: 'sshR-empty-icon' }, props.icon) : null,
props.title ? h('span', { className: 'sshR-empty-title' }, props.title) : null,
props.hint ? h('span', { className: 'sshR-empty-hint' }, props.hint) : null,
props.action ? h('span', { className: 'sshR-empty-actions' }, props.action) : null
)
}
function ErrorRow(props) {
const message = props.message ?? props.error ?? t('common.unknownError')
const retryLabel = props.retryLabel || t('common.retry')
return h('div', {
className: joinClasses(['sshR-error-row', props.className]),
role: 'alert'
},
h('span', { className: 'sshR-error-icon' }, h(Icon, { name: 'alert', size: 14 })),
h('span', { className: 'sshR-error-text' },
h('span', null, String(message)),
props.detail ? h('span', { className: 'sshR-error-detail' }, String(props.detail)) : null,
props.code ? h('span', { className: 'sshR-error-detail' }, String(props.code)) : null
),
props.onRetry || props.onDismiss
? h('span', { className: 'sshR-error-actions' },
props.onRetry ? h(Btn, { size: 'sm', kind: 'outline', onClick: props.onRetry }, retryLabel) : null,
props.onDismiss ? h(IconBtn, { name: 'x', size: 12, title: t('common.close'), onClick: props.onDismiss }) : null
)
: null
)
}
function effectiveDshVersion(settings) {
return String(settings?.resolvedDshVersion || settings?.dshVersion || '')
}
function stateLabel(state) {
const key = `panel.state.${state || 'unknown'}`
return t(key)
}
function fmtBytes(bytes) {
if (!Number.isFinite(bytes) || bytes <= 0) return '—'
if (DshUI && typeof DshUI.fileSizeText === 'function') return DshUI.fileSizeText(bytes)
const units = ['B', 'KiB', 'MiB', 'GiB']
let value = bytes
let index = 0
while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1 }
return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`
}
function fmtUptime(seconds) {
if (!Number.isFinite(seconds) || seconds < 0) return '—'
const total = Math.floor(seconds)
const days = Math.floor(total / 86400)
const hours = Math.floor((total % 86400) / 3600)
const minutes = Math.floor((total % 3600) / 60)
const secs = total % 60
const unit = (key, count) => t(key, { count })
const parts = days > 0
? [unit('common.uptimeDays', days), unit('common.uptimeHours', hours)]
: hours > 0
? [unit('common.uptimeHours', hours), unit('common.uptimeMinutes', minutes)]
: minutes > 0
? [unit('common.uptimeMinutes', minutes), unit('common.uptimeSeconds', secs)]
: [unit('common.uptimeSeconds', secs)]
const english = typeof isEnglishUi === 'function' ? isEnglishUi() : false
return parts.join(english ? ' ' : '')
}
function fmtRelative(iso) {
const time = typeof iso === 'number' ? iso : Date.parse(String(iso || ''))
if (!Number.isFinite(time)) return ''
const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000))
if (seconds < 60) return t('common.justNow')
if (DshUI && typeof DshUI.relativeTime === 'function') {
const bucket = DshUI.relativeTime(time, Date.now())
if (bucket && bucket.unit === 'minutes') return t('common.minutesAgo', { count: bucket.n })
if (bucket && bucket.unit === 'hours') return t('common.hoursAgo', { count: bucket.n })
if (bucket && bucket.unit === 'days') return t('common.daysAgo', { count: bucket.n })
if (bucket && bucket.unit === 'months') return t('common.monthsAgo', { count: bucket.n })
if (bucket && bucket.unit === 'years') return t('common.yearsAgo', { count: bucket.n })
}
const minutes = Math.floor(seconds / 60)
if (minutes < 60) return t('common.minutesAgo', { count: minutes })
const hours = Math.floor(minutes / 60)
if (hours < 24) return t('common.hoursAgo', { count: hours })
return t('common.daysAgo', { count: Math.floor(hours / 24) })
}
async function copyText(text, options = {}) {
const silent = Boolean(options && options.silent)
const value = text == null ? '' : String(text)
if (!value) return false
const fail = () => {
if (!silent && typeof copyFailureNotice === 'function') copyFailureNotice()
return false
}
if (DshUI && typeof DshUI.writeClipboard === 'function') {
try {
const ok = await DshUI.writeClipboard(value)
if (ok) return true
} catch (error) {
}
}
try {
if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
await navigator.clipboard.writeText(value)
return true
}
} catch (error) {
}
try {
const area = document.createElement('textarea')
area.value = value
area.setAttribute('readonly', '')
area.style.position = 'fixed'
area.style.top = '-1000px'
area.style.opacity = '0'
document.body.appendChild(area)
area.select()
const ok = document.execCommand('copy')
document.body.removeChild(area)
return ok ? true : fail()
} catch (error) {
return fail()
}
}
let copyFailureEl = null
let copyFailureTimer = 0
function copyFailureNotice() {
try {
if (typeof document === 'undefined' || !document.body) return
if (!copyFailureEl || !copyFailureEl.parentNode) {
copyFailureEl = document.createElement('div')
copyFailureEl.className = 'sshR-copy-fail'
copyFailureEl.setAttribute('role', 'alert')
copyFailureEl.setAttribute('aria-live', 'assertive')
document.body.appendChild(copyFailureEl)
}
copyFailureEl.textContent = t('common.copyFailed')
if (copyFailureTimer) window.clearTimeout(copyFailureTimer)
copyFailureTimer = window.setTimeout(() => {
copyFailureTimer = 0
if (copyFailureEl && copyFailureEl.parentNode) copyFailureEl.parentNode.removeChild(copyFailureEl)
copyFailureEl = null
}, 4000)
} catch (error) {
}
}
function useVisibility() {
const [visible, setVisible] = useState(() => typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')
useEffect(() => {
const sync = () => setVisible(document.visibilityState !== 'hidden')
document.addEventListener('visibilitychange', sync)
return () => document.removeEventListener('visibilitychange', sync)
}, [])
return visible
}
function errorMessage(error) {
return String((error && error.message) || error || t('common.unknownError'))
}
function hostAuthLabel(host) {
const kind = host && host.auth ? host.auth.kind : ''
if (kind === 'agent') return t('z.authAgent')
if (kind === 'key') return t('z.authKey')
return t('z.authPassword')
}
const JOB_TAIL_LIMIT = 400
function jobPollUrl(jobId, cursor) {
const since = cursor === null || cursor === undefined ? '' : `&since=${cursor}`
return `/ssh-remote/jobs?id=${encodeURIComponent(jobId)}${since}`
}
function mergeJobLines(previous, job, limit) {
const incoming = Array.isArray(job?.lines) ? job.lines : []
const replace = job?.incremental !== true || job?.lost === true
const merged = replace ? incoming.slice() : (previous || []).concat(incoming)
return merged.slice(-limit)
}
function useJob(jobId, onDone) {
const [job, setJob] = useState(null)
const [error, setError] = useState('')
useEffect(() => {
if (!jobId) { setJob(null); return undefined }
let stopped = false
let timer = null
let failures = 0
let cursor = null
let lines = []
let previousState = ''
const schedule = (delay) => {
if (!stopped) timer = setTimeout(tick, delay)
}
const tick = async () => {
if (stopped) return
if (typeof document !== 'undefined' && document.hidden) {
schedule(5000)
return
}
try {
const data = await api('GET', jobPollUrl(jobId, cursor))
if (stopped) return
const nextLines = mergeJobLines(lines, data.job, JOB_TAIL_LIMIT)
const incremental = data.job.incremental === true && typeof data.job.cursor === 'number'
const nextCursor = incremental ? data.job.cursor : null
const changed = !incremental || nextCursor !== cursor || data.job.state !== previousState
cursor = nextCursor
previousState = data.job.state
lines = nextLines
if (changed) setJob({ ...data.job, lines })
setError('')
failures = 0
if (data.job.state === 'succeeded' || data.job.state === 'failed' || data.job.state === 'cancelled') {
if (onDone) onDone({ ...data.job, lines })
return
}
} catch (err) {
if (stopped) return
setError(errorMessage(err))
failures += 1
}
schedule(Math.min(5000, 900 * (2 ** Math.min(failures, 3))))
}
const onVisible = () => {
if (typeof document === 'undefined' || document.hidden) return
if (timer) { clearTimeout(timer); timer = null }
void tick()
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
void tick()
return () => {
stopped = true
if (timer) clearTimeout(timer)
if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
}
}, [jobId])
return { job, error }
}
    const QUICK_CSS = String.raw`.sshR-quick-overlay{position:fixed;inset:0;z-index:1215;display:flex;align-items:flex-start;justify-content:center;padding:12vh 12px 16px;background:var(--dsw-alias-bg-mask-1);-webkit-backdrop-filter:var(--dsw-mask-blur);backdrop-filter:var(--dsw-mask-blur)}
.sshR-quick{box-sizing:border-box;display:flex;width:min(560px,calc(100vw - 24px));max-height:min(480px,70vh);flex-direction:column;overflow:hidden;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height)}
.sshR-quick-head{display:flex;flex:none;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-tertiary)}
.sshR-quick-searchwrap{display:flex;min-width:0;flex:1;align-items:center}
.sshR-quick-search{width:100%;box-sizing:border-box;border:0;background:transparent;outline:none;font-family:inherit;font-size:var(--dsw-font-base-16-font-size);line-height:var(--dsw-font-base-16-line-height);color:var(--dsw-alias-label-primary)}
.sshR-quick-search::placeholder{color:var(--dsw-alias-label-tertiary)}
.sshR-quick-search:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-quick-body{display:flex;min-height:0;flex:1;flex-direction:column;gap:2px;overflow-y:auto;overscroll-behavior:contain;padding:6px 6px 12px;outline:none}
.sshR-quick-body:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.sshR-quick-body::-webkit-scrollbar{width:10px}
.sshR-quick-body::-webkit-scrollbar-thumb{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-scrollbar-bg-l2)}
.sshR-quick-group{display:flex;flex-direction:column;gap:2px}
.sshR-quick-group-head{padding:6px 8px 2px;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);font-weight:600;color:var(--dsw-alias-label-tertiary);text-align:left}
.sshR-quick-item{box-sizing:border-box;display:flex;width:100%;min-height:34px;align-items:center;gap:8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;padding:7px 8px;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color 120ms ease}
.sshR-quick-item:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-quick-item[data-active=true]{background:var(--dsw-alias-interactive-bg-active)}
.sshR-quick-item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
.sshR-quick-item[data-disabled=true]{opacity:.45;cursor:default}
.sshR-quick-item[data-disabled=true]:hover{background:transparent}
.sshR-quick-item-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:1px}
.sshR-quick-item-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.sshR-quick-item-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-quick-item-side{display:flex;flex:none;align-items:center;gap:6px;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-quick-item-side-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-quick-loading{display:flex;align-items:center;gap:8px;padding:8px;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-quick-foot{display:flex;flex:none;align-items:center;gap:12px;overflow:hidden;padding:6px 14px;border-top:1px solid var(--dsw-alias-border-l1)}
.sshR-quick-hint{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
@media (max-width:340px){
  .sshR-quick-overlay{padding-top:6vh}
  .sshR-quick-item-side-text{display:none}
}
@media (prefers-reduced-motion:reduce){
  .sshR-quick-item{transition:none}
}`
    addCss(QUICK_CSS, 'sshR-quick')

    const DIALOG_CSS = String.raw`.sshR-dialog-overlay{position:fixed;inset:0;z-index:1210;display:flex;align-items:center;justify-content:center;padding:16px;background:var(--dsw-alias-bg-mask-1);-webkit-backdrop-filter:var(--dsw-mask-blur);backdrop-filter:var(--dsw-mask-blur)}
.sshR-dialog-card{display:flex;max-height:84vh;flex-direction:column;overflow:hidden;border-radius:var(--dsw-radius-lg);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-prominent);font-family:var(--dsw-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);outline:none}
.sshR-dialog-card:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-dialog-head{display:flex;flex:none;align-items:flex-start;gap:12px;padding:16px 20px 12px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sshR-dialog-head-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.sshR-dialog-title{margin:0;font-size:var(--dsw-font-base-16-font-size);font-weight:600;line-height:var(--dsw-font-base-16-line-height);color:var(--dsw-alias-label-primary)}
.sshR-dialog-subtitle{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-dialog-head-actions{display:flex;flex:none;align-items:center;gap:8px}
.sshR-dialog-body{display:flex;min-height:0;flex:1;flex-direction:column;gap:12px;padding:14px 20px 0}
.sshR-dialog-foot{display:flex;flex:none;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;border-top:1px solid var(--dsw-alias-border-l1)}
.sshR-dialog-foot-left{display:flex;min-width:0;align-items:center;gap:10px;overflow:hidden}
.sshR-dialog-foot-actions{display:flex;flex:none;align-items:center;gap:8px;margin-left:auto}
.sshR-dialog-count{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);font-weight:500;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.sshR-dialog-hint{display:flex;min-width:0;align-items:center;gap:6px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sshR-dialog-busy{display:flex;flex:none;align-items:center;gap:6px;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-dialog-card[data-busy=true] .sshR-dialog-body{pointer-events:none;opacity:.7}
.sshR-dialog-state{display:flex;min-height:0;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:28px 16px;text-align:center;color:var(--dsw-alias-label-secondary)}
.sshR-dialog-state-text{font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-dialog-state-actions{display:flex;align-items:center;gap:8px;margin-top:4px}
.sshR-dialog-focuswrap{display:inline-flex}
.sshR-dialog-confirm{display:flex;flex-direction:column;gap:10px;padding-bottom:4px}
.sshR-dialog-confirm-text{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-dialog-confirm-note{margin:0;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-dialog-toast-host{position:fixed;right:24px;bottom:24px;z-index:1260;display:flex;width:min(24rem,calc(100vw - 48px));flex-direction:column;gap:8px}
.sshR-dialog-toast{display:flex;align-items:flex-start;gap:8px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-overlay);padding:10px 12px;color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-dialog-toast-icon{display:flex;flex:none;margin-top:1px;color:var(--dsw-alias-state-success)}
.sshR-dialog-toast[data-tone=warn] .sshR-dialog-toast-icon{color:var(--dsw-alias-state-warn)}
.sshR-dialog-toast[data-tone=error] .sshR-dialog-toast-icon{color:var(--dsw-alias-state-error)}
.sshR-dialog-toast-text{min-width:0;flex:1;overflow-wrap:anywhere}
.sshR-import-stack{display:flex;min-height:0;flex:1;flex-direction:column;gap:10px;overflow:hidden}
.sshR-import{display:flex;min-height:0;flex:1;flex-direction:column;gap:10px}
.sshR-import-tabs{align-self:flex-start}
.sshR-import-modehint{margin:0;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-import-toolbar{display:flex;flex:none;align-items:center;justify-content:space-between;gap:8px}
.sshR-import-searchwrap{position:relative;display:flex;min-width:0;flex:1;align-items:center}
.sshR-import-search{flex:1;min-width:0}
.sshR-import-tools{display:flex;flex:none;align-items:center;gap:4px}
.sshR-import-main{display:flex;min-height:0;flex:1;gap:14px}
.sshR-import-listcol{display:flex;min-width:0;min-height:0;flex:1;flex-direction:column;gap:8px;border-right:1px solid var(--dsw-alias-border-l1);padding-right:14px}
.sshR-import-listwrap{display:flex;min-height:0;flex:1;flex-direction:column;outline:none}
.sshR-import-listwrap:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px;border-radius:var(--dsw-radius-sm)}
.sshR-import-list{min-height:0;flex:1;overflow-x:hidden;overflow-y:auto;padding-bottom:12px}
.sshR-import-row{display:flex;align-items:flex-start;gap:8px;border-radius:var(--dsw-radius-sm);border:1px solid transparent;padding:7px 8px;cursor:pointer;transition:background-color 120ms ease,border-color 120ms ease}
.sshR-import-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-import-row[data-active=true]{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l2)}
.sshR-import-row[data-selected=true]{background:var(--dsw-alias-interactive-bg-active)}
.sshR-import-row[data-disabled=true]{cursor:default}
.sshR-import-row[data-disabled=true] .sshR-import-row-title{color:var(--dsw-alias-label-tertiary)}
.sshR-import-row-main{display:flex;min-width:0;flex:1;flex-direction:column;gap:1px}
.sshR-import-row-title{overflow:hidden;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap}
.sshR-import-row-sub{overflow:hidden;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap}
.sshR-import-row-tags{display:flex;max-width:46%;flex:none;flex-wrap:wrap;justify-content:flex-end;gap:4px}
.sshR-import-check{display:flex;flex:none;align-items:center;padding-top:2px}
.sshR-import-detail{display:flex;width:320px;min-height:0;flex:none;flex-direction:column;gap:10px;overflow-y:auto;padding-bottom:12px}
.sshR-import-detail-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.sshR-import-detail-name{min-width:0;overflow-wrap:anywhere;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-s-14-font-size);line-height:var(--dsw-font-s-14-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-import-detail-grid{display:flex;flex-direction:column;gap:6px;margin:0}
.sshR-import-detail-row{display:flex;flex-direction:column;gap:1px;margin:0}
.sshR-import-detail-key{font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-import-detail-value{overflow-wrap:anywhere;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-import-detail-value[data-mono=true]{font-family:var(--dsw-font-markdown-code-block-font-family)}
.sshR-import-detail-action{display:flex;align-items:center;gap:6px}
.sshR-import-errors{display:flex;flex-direction:column;gap:4px;border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px}
.sshR-import-errors-head{display:flex;width:100%;align-items:center;gap:6px;border:0;background:transparent;padding:2px 0;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);text-align:left;cursor:pointer}
.sshR-import-errors-head:hover{color:var(--dsw-alias-label-primary)}
.sshR-import-errors-head:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-import-errors-list{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}
.sshR-import-error-item{overflow-wrap:anywhere;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-import-files{overflow:hidden;padding-bottom:10px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap}
.sshR-import-skeleton{display:flex;width:min(520px,100%);flex-direction:column;gap:8px;padding:4px}
.sshR-import-skeleton-row{display:flex;align-items:center;gap:8px}
.sshR-import-skeleton-check{width:14px;height:14px;flex:none;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-layer-1)}
.sshR-import-skeleton-bar{height:32px;flex:1;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1)}
.sshR-import-result{display:flex;min-height:0;flex:1;flex-direction:column;gap:10px;overflow-y:auto;padding-bottom:12px}
.sshR-import-result-summary{margin:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-import-result-group{display:flex;flex-direction:column;gap:5px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);padding:10px 12px}
.sshR-import-result-head{display:flex;align-items:center;gap:6px;font-size:var(--dsw-font-xxs-12-font-size);font-weight:600;line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary)}
.sshR-import-result-list{display:flex;flex-direction:column;gap:2px;margin:0;padding:0;list-style:none}
.sshR-import-result-row{display:flex;align-items:baseline;gap:8px;overflow-wrap:anywhere;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-import-result-alias{flex:none;font-family:var(--dsw-font-markdown-code-block-font-family);color:var(--dsw-alias-label-secondary)}
.sshR-import-result-reason{min-width:0;color:var(--dsw-alias-label-tertiary)}
.sshR-import-result-empty{margin:0;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-dialog-card[data-narrow=true] .sshR-import-main{flex-direction:column;gap:10px;overflow-y:auto}
.sshR-dialog-card[data-narrow=true] .sshR-import-listcol{min-height:160px;max-height:38vh;border-right:0;padding-right:0}
.sshR-dialog-card[data-narrow=true] .sshR-import-detail{width:auto;flex:none;border-top:1px solid var(--dsw-alias-border-l1);padding-top:10px;overflow:visible}
.sshR-known{display:flex;min-height:0;flex:1;flex-direction:column;gap:10px}
.sshR-known-toolbar{display:flex;flex:none;align-items:center;gap:8px}
.sshR-known-searchwrap{position:relative;display:flex;min-width:0;flex:1;align-items:center}
.sshR-known-search{flex:1;min-width:0}
.sshR-known-count{flex:none;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.sshR-known-listwrap{display:flex;min-height:0;flex:1;flex-direction:column;outline:none}
.sshR-known-listwrap:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px;border-radius:var(--dsw-radius-sm)}
.sshR-known-list{min-height:0;flex:1;overflow-x:hidden;overflow-y:auto;padding-bottom:12px}
.sshR-known-head{position:sticky;top:0;z-index:1;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1.6fr) minmax(0,.7fr) minmax(0,.75fr) minmax(0,.75fr) minmax(0,.8fr) auto;align-items:center;gap:10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);padding:6px 10px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-known-row{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1.6fr) minmax(0,.7fr) minmax(0,.75fr) minmax(0,.75fr) minmax(0,.8fr) auto;align-items:center;gap:10px;border-bottom:1px solid var(--dsw-alias-border-l1);padding:8px 10px;transition:background-color 120ms ease}
.sshR-known-row:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-known-cell{min-width:0;display:flex;flex-direction:column;gap:1px}
.sshR-known-addr{overflow:hidden;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary);text-overflow:ellipsis;white-space:nowrap}
.sshR-known-addrsub{display:none;overflow:hidden;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap}
.sshR-known-fp{display:flex;min-width:0;align-items:center;gap:4px}
.sshR-known-fp-text{min-width:0;overflow:hidden;font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap}
.sshR-known-copied{flex:none;font-size:var(--dsw-font-xxxs-11-font-size);color:var(--dsw-alias-state-success)}
.sshR-known-algo{overflow:hidden;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary);text-overflow:ellipsis;white-space:nowrap}
.sshR-known-time{overflow:hidden;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);text-overflow:ellipsis;white-space:nowrap}
.sshR-known-nohost{font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-known-hosts{display:flex;min-width:0;flex-wrap:wrap;gap:3px}
.sshR-known-actions{display:flex;flex:none;align-items:center;justify-content:flex-end;gap:6px}
.sshR-known-actions .rem-primitive-icon-btn:hover:not(:disabled){color:var(--dsw-alias-state-error)}
.sshR-known-limit{margin:0;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-known-row[data-busy=true]{opacity:.6;pointer-events:none}
.sshR-dialog-card[data-narrow=true] .sshR-known-head{display:none}
.sshR-dialog-card[data-narrow=true] .sshR-known-row{display:flex;flex-direction:column;align-items:stretch;gap:5px;padding:10px 8px}
.sshR-dialog-card[data-narrow=true] .sshR-known-addrsub{display:block}
.sshR-dialog-card[data-narrow=true] .sshR-known-algo,.sshR-dialog-card[data-narrow=true] .sshR-known-time{display:none}
.sshR-dialog-card[data-narrow=true] .sshR-known-actions{justify-content:flex-start}`
    addCss(DIALOG_CSS, 'sshR-dialogs')
    const FILES_EXTRA_CSS = `.dsh-ssh-file-preview .sshR-files-toolbar{display:flex;flex:none;align-items:center;gap:10px;height:36px;box-sizing:border-box;padding:0 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-toolbar-path{display:flex;flex:1;min-width:0;align-items:center;gap:6px}
.sshR-files-toolbar-icon{display:inline-flex;flex:none;align-items:center;color:var(--dsw-alias-label-tertiary)}
.sshR-files-toolbar-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rem-mono);font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height)}
.sshR-files-toolbar-meta{display:flex;flex:none;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);white-space:nowrap}
.sshR-files-toolbar-size{color:var(--dsw-alias-label-secondary)}
.sshR-files-toolbar-dot{opacity:.6}
.sshR-files-toolbar-time{font-variant-numeric:tabular-nums}
.sshR-files-toolbar-actions{display:flex;flex:none;align-items:center;gap:2px}
.dsh-ssh-file-preview .sshR-files-tool-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}
.dsh-ssh-file-preview .sshR-files-tool-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-ssh-file-preview .sshR-files-tool-btn:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.dsh-ssh-file-preview .sshR-files-tool-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-files-tool-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-editbar{display:flex;flex:none;flex-direction:column;gap:6px;padding:6px 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height)}
.sshR-files-editbar-main{display:flex;flex:none;align-items:center;gap:8px;min-width:0}
.sshR-files-editbar-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.sshR-files-editbar[data-state="saved"] .sshR-files-editbar-text{color:var(--dsw-alias-state-success-primary)}
.sshR-files-editbar[data-state="conflict"] .sshR-files-editbar-text{color:var(--dsw-alias-state-warn-label)}
.sshR-files-editbar[data-state="error"] .sshR-files-editbar-text{color:var(--dsw-alias-state-error-primary)}
.sshR-files-editbar-time{flex:none;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.sshR-files-editbar-local{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}
.sshR-files-editbar-actions{display:flex;flex:none;align-items:center;gap:6px;margin-left:auto}
.sshR-files-conflict{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent);border-radius:var(--dsw-radius-sm);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,transparent)}
.sshR-files-conflict-row{display:flex;gap:8px;min-width:0;color:var(--dsw-alias-label-secondary)}
.sshR-files-conflict-label{flex:none;color:var(--dsw-alias-label-tertiary)}
.sshR-files-conflict-value{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--rem-mono)}
.sshR-files-conflict-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:2px}
.sshR-files-edit-error{display:flex;flex:none;align-items:flex-start;gap:8px;padding:8px 10px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sshR-files-diff{display:flex;flex:none;flex-direction:column;gap:4px;margin-top:4px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1)}
.sshR-files-diff-toggle{flex:none}
.sshR-files-conflict-actions .sshR-files-diff-toggle{height:24px;padding:0 6px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-hint{color:var(--dsw-alias-label-tertiary);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-note{padding:4px 2px;color:var(--dsw-alias-label-secondary)}
.sshR-files-diff-hunks{max-height:16rem;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-base);font-family:var(--dsw-font-markdown-code-block-font-family);font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-files-diff-row{display:flex;align-items:flex-start;width:max-content;min-width:100%;box-sizing:border-box}
.sshR-files-diff-no{flex:none;width:3rem;box-sizing:border-box;padding:0 6px;text-align:right;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;user-select:none}
.sshR-files-diff-text{flex:1;min-width:0;padding:0 8px 0 4px;white-space:pre;color:var(--dsw-alias-label-primary)}
.sshR-files-diff-row[data-op="add"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.sshR-files-diff-row[data-op="add"] .sshR-files-diff-text{color:var(--dsw-alias-state-success-primary)}
.sshR-files-diff-row[data-op="del"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.sshR-files-diff-row[data-op="del"] .sshR-files-diff-text{color:var(--dsw-alias-state-error-primary)}
.sshR-files-diff-row[data-op="ctx"]{background:transparent}
.sshR-files-settings-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px}
.sshR-files-notice{position:fixed;right:16px;bottom:16px;z-index:60;box-sizing:border-box;max-width:min(360px,calc(100vw - 32px));padding:10px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);box-shadow:var(--dsw-elevation-panel);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);pointer-events:none}
@container (max-width: 560px){
  .dsh-ssh-file-preview .sshR-files-toolbar{gap:6px;padding:0 6px}
  .sshR-files-toolbar-meta{display:none}
  .dsh-ssh-file-preview .sshR-files-tool-btn{padding:0 5px}
  .sshR-files-tool-label{display:none}
  .sshR-files-editbar{padding:6px}
  .sshR-files-editbar-local{display:none}
}`
    addCss(FILES_EXTRA_CSS, 'sshR-files-extra')
function pathInputTrim(raw) {
return String(raw ?? '').trim()
}
function pathInputHasSeparator(value) {
return value.includes('/') || value.includes('\\')
}
function pathInputIsDriveAbsolute(value) {
return /^[A-Za-z]:[\\/]/u.test(value)
}
function pathInputIsUnc(value) {
return /^\\\\[^\\/]/u.test(value)
}
function pathInputLooksAbsolute(value) {
return value.startsWith('/') || pathInputIsDriveAbsolute(value) || pathInputIsUnc(value)
}
function pathInputLooksHome(value) {
return value === '~' || value.startsWith('~/') || value.startsWith('~\\')
}
function pathInputLooksRelative(value) {
if (value === '.' || value === '..') return true
if (/^\.\.?[\\/]/u.test(value)) return true
return pathInputHasSeparator(value)
}
function classifyPathInput(raw, ctx) {
const value = pathInputTrim(raw)
if (!value) return { kind: 'search', value: '' }
if (pathInputLooksAbsolute(value)) return { kind: 'absolute', value }
if (pathInputLooksHome(value)) return { kind: 'home', value }
if (pathInputLooksRelative(value)) return { kind: 'relative', value }
return { kind: 'search', value }
}
function pathInputLooksWindows(value) {
return pathInputIsDriveAbsolute(value) || pathInputIsUnc(value) || value.includes('\\')
}
function pathInputPlatform(value, ctx) {
const declared = ctx?.platform
if (declared === 'win32' || declared === 'posix') return declared
return pathInputLooksWindows(value) ? 'win32' : 'posix'
}
function pathInputStyleSeparator(value, platform) {
if (platform !== 'win32') return '/'
const back = value.indexOf('\\')
const forward = value.indexOf('/')
if (back === -1 && forward === -1) return '\\'
if (back === -1) return '/'
if (forward === -1) return '\\'
return back < forward ? '\\' : '/'
}
function pathInputSegments(text) {
return text.split(/[\\/]+/u).filter((segment) => segment && segment !== '.')
}
function pathInputSplitRoot(text, platform) {
if (platform === 'win32') {
const unc = /^\\\\([^\\/]+)(?:[\\/]+([^\\/]+))?/u.exec(text)
if (unc) {
const root = unc[2] ? `\\\\${unc[1]}\\${unc[2]}` : `\\\\${unc[1]}`
return { root, rest: text.slice(unc[0].length) }
}
const drive = /^([A-Za-z]):/u.exec(text)
if (drive) return { root: `${drive[1]}:`, rest: text.slice(2) }
return { root: '', rest: text }
}
if (text.startsWith('/')) return { root: '/', rest: text.replace(/^\/+/u, '') }
return { root: '', rest: text }
}
function pathInputReduce(base, more) {
const out = base.slice()
for (const segment of more) {
if (!segment || segment === '.') continue
if (segment === '..') {
if (out.length > 0) out.pop()
continue
}
out.push(segment)
}
return out
}
function pathInputJoin(root, segments, sep) {
const body = segments.join(sep)
if (!root) return body
if (root === '/') return `/${body}`
if (!body) return /^[A-Za-z]:$/u.test(root) ? `${root}${sep}` : root
return `${root}${sep}${body}`
}
function pathInputNormalize(text, platform) {
const trimmed = pathInputTrim(text)
if (!trimmed) return ''
const { root, rest } = pathInputSplitRoot(trimmed, platform)
return pathInputJoin(
root,
pathInputReduce([], pathInputSegments(rest)),
pathInputStyleSeparator(trimmed, platform)
)
}
function pathInputCombine(base, extra, platform) {
const baseText = pathInputTrim(base)
if (!baseText) return ''
const { root, rest } = pathInputSplitRoot(baseText, platform)
const sep = pathInputStyleSeparator(baseText, platform)
const segments = pathInputReduce(
pathInputReduce([], pathInputSegments(rest)),
pathInputSegments(pathInputTrim(extra))
)
return pathInputJoin(root, segments, sep)
}
function resolvePathInput(raw, ctx) {
const context = ctx || {}
const { kind, value } = classifyPathInput(raw, context)
if (kind === 'search') return ''
if (kind === 'absolute') {
return pathInputNormalize(value, pathInputLooksWindows(value) ? 'win32' : 'posix')
}
if (kind === 'home') {
const home = pathInputTrim(context.homeDir)
if (!home) return ''
const platform = pathInputPlatform(home, context)
const rest = value.slice(1).replace(/^[\\/]+/u, '')
if (!rest) return pathInputNormalize(home, platform)
return pathInputCombine(home, rest, platform)
}
const cwd = pathInputTrim(context.cwd)
if (!cwd) return ''
return pathInputCombine(cwd, value, pathInputPlatform(cwd, context))
}
    const TRANSFERS_CSS = `.sshR-transfers{display:flex;flex-direction:column;gap:10px;min-width:0}
.sshR-transfers-head{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-transfers-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-transfers-count{min-width:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-transfers-actions{display:flex;align-items:center;gap:4px;margin-left:auto}
.sshR-transfers-body{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-transfers-list{display:flex;flex-direction:column;gap:8px;min-width:0}
.sshR-transfers-loading{display:flex;align-items:center;gap:8px;padding:8px 0;color:var(--dsw-alias-label-secondary)}
.sshR-transfers-error{width:100%}
.sshR-transfer-row{display:flex;align-items:flex-start;gap:10px;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:10px 12px;transition:border-color .12s ease}
.sshR-transfer-row:hover{border-color:var(--dsw-alias-border-l4)}
.sshR-transfer-row[data-state=failed]{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 45%,transparent)}
.sshR-transfer-op{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.sshR-transfer-main{display:flex;flex:1;flex-direction:column;gap:6px;min-width:0}
.sshR-transfer-head{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-transfer-name{flex:1;min-width:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);color:var(--dsw-alias-label-primary)}
.sshR-transfer-bar{position:relative;overflow:hidden;width:100%;height:4px;border-radius:999px;background:var(--dsw-alias-bg-layer-3)}
.sshR-transfer-bar-fill{height:100%;width:var(--sshR-progress,0%);border-radius:inherit;background:var(--dsw-alias-state-business-primary);transition:width .2s ease}
.sshR-transfer-bar[data-state=done] .sshR-transfer-bar-fill{background:var(--dsw-alias-state-success-primary)}
.sshR-transfer-bar[data-state=failed] .sshR-transfer-bar-fill{background:var(--dsw-alias-state-error-primary)}
.sshR-transfer-bar[data-indeterminate=true] .sshR-transfer-bar-fill{width:35%;background:var(--dsw-alias-label-tertiary)}
.sshR-transfer-bar[data-state=running][data-indeterminate=true] .sshR-transfer-bar-fill{animation:sshR-transfer-slide 1.2s ease-in-out infinite}
@keyframes sshR-transfer-slide{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}
.sshR-transfer-meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.sshR-transfer-meta-item{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-transfer-error{width:100%}
.sshR-transfer-cancel{flex:none;align-self:center}
.sshR-transfer-retry{flex:none;align-self:center;display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer}
.sshR-transfer-retry:hover{border-color:var(--dsw-alias-border-l4);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-transfer-retry:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.sshR-transfer-retry:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
@media (max-width:560px){
  .sshR-transfer-row{flex-wrap:wrap}
  .sshR-transfer-cancel{margin-left:34px}
  .sshR-transfer-retry{margin-left:34px}
}
@container (max-width:560px){
  .sshR-transfer-row{flex-wrap:wrap}
  .sshR-transfer-cancel{margin-left:34px}
  .sshR-transfer-retry{margin-left:34px}
}
.sshR-files-actions{display:flex;flex:none;align-items:center;gap:6px;padding:0 6px 6px}
.sshR-files-upload-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);font:inherit;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer}
.sshR-files-upload-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sshR-files-upload-btn:disabled{background:transparent;color:var(--dsw-alias-label-tertiary);opacity:.5;cursor:default}
.sshR-files-upload-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-files-upload-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-upload-panel{display:flex;flex:none;flex-direction:column;gap:10px;min-width:0;margin:0 6px 10px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1)}
.sshR-upload-head{display:flex;align-items:flex-start;gap:8px;min-width:0}
.sshR-upload-head-main{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.sshR-upload-title{margin:0;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);font-weight:600;color:var(--dsw-alias-label-primary)}
.sshR-upload-target{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-upload-head-actions{display:flex;flex:none;align-items:center;gap:4px}
.sshR-upload-browse{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-upload-label{flex:none;font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);font-weight:500;color:var(--dsw-alias-label-secondary)}
.sshR-upload-files{display:flex;flex-direction:column;gap:6px;min-width:0}
.sshR-upload-bar{display:flex;align-items:center;gap:8px;min-width:0}
.sshR-upload-bar> :last-child{margin-left:auto}
.sshR-upload-count{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary)}
.sshR-upload-list{display:flex;flex-direction:column;gap:2px;max-height:180px;overflow:auto;padding:2px;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-2)}
.sshR-upload-row{display:flex;align-items:center;gap:8px;min-width:0;padding:2px 4px}
.sshR-upload-size{flex:none;margin-left:auto;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.sshR-upload-state{display:flex;align-items:center;gap:8px;padding:6px 0;color:var(--dsw-alias-label-secondary)}
.sshR-upload-error{width:100%}
.sshR-upload-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.sshR-upload-conflict{display:flex;align-items:center;gap:6px;min-width:0}
.sshR-upload-actions{display:flex;align-items:center;gap:8px;margin-left:auto}
@media (max-width:560px){
  .sshR-upload-actions{width:100%;justify-content:flex-end;margin-left:0}
}
@container (max-width:560px){
  .sshR-upload-actions{width:100%;justify-content:flex-end;margin-left:0}
}`
    addCss(TRANSFERS_CSS, 'sshR-transfers')
const backgroundFlow = (() => {
const listeners = new Set()
const state = {
phase: 'idle',
kind: '',
targetKind: 'ssh',
title: '',
device: '',
hostId: '',
path: '',
name: '',
jobId: '',
lines: [],
confirm: null,
phases: [],
result: null,
workspace: null,
error: '',
errorCode: '',
errorReason: '',
errorHint: '',
errorStage: '',
errorAction: '',
minimized: false,
startedAt: 0,
endedAt: 0
}
let runToken = 0
let timer = null
const emit = () => {
for (const fn of [...listeners]) {
try { fn() } catch {   }
}
}
const update = (patch) => { Object.assign(state, patch); emit() }
const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null } }
const sleep = (ms) => new Promise((resolve) => { timer = setTimeout(resolve, ms) })
const setPhase = (key, status) => {
const now = Date.now()
update({
phases: state.phases.map((row) => {
if (row.key !== key || row.status === status) return row
const times = row.times || {}
if (status === 'active') times.start = times.start || now
if (status === 'complete' || status === 'failed') times.end = times.end || now
return { ...row, status, times }
})
})
}
const fail = (token, error) => {
if (token !== runToken) return
const message = errorMessage(error)
update({
phase: 'failed',
error: message,
errorCode: error?.code || '',
errorReason: error?.reason || '',
errorHint: error?.hint || '',
errorStage: errorStageOf(error),
errorAction: errorActionOf(error),
lines: [...state.lines, message],
phases: state.phases.map((row) => (row.status === 'active' ? { ...row, status: 'failed' } : row)),
endedAt: Date.now()
})
}
const pollJob = async (token, jobId) => {
let cursor = null
let lines = []
let previousState = ''
while (token === runToken) {
if (typeof document !== 'undefined' && document.hidden) {
await sleep(2000)
continue
}
const data = await api('GET', jobPollUrl(jobId, cursor)).catch((error) => {
if (/job not found/iu.test(errorMessage(error))) {
throw new Error(t('job.interrupted'))
}
throw error
})
if (token !== runToken) return
const job = data.job
const incremental = job.incremental === true && typeof job.cursor === 'number'
const nextCursor = incremental ? job.cursor : null
const changed = !incremental || nextCursor !== cursor || job.state !== previousState
cursor = nextCursor
previousState = job.state
lines = mergeJobLines(lines, job, 240)
if (changed) update({ lines })
if (job.state === 'succeeded') {
update({
phase: 'done',
result: job.result || null,
workspace: job.result && job.result.id ? job.result : state.workspace,
phases: state.phases.map((row) => ({ ...row, status: 'complete' })),
endedAt: Date.now()
})
return
}
if (job.state === 'failed' || job.state === 'cancelled') {
const failure = new Error(job.error || t('job.failed'))
failure.code = job.errorCode || ''
failure.reason = job.errorReason || ''
failure.hint = job.errorHint || ''
failure.retryable = job.errorRetryable
throw failure
}
await sleep(700)
}
}
const begin = (kind, options) => {
runToken += 1
stopTimer()
const channelLabel = phaseChannelLabel(options.targetKind || 'ssh')
const stages = [
{ key: 'channel', label: channelLabel, status: 'active' },
{ key: 'identify', label: t('z.phase.identify'), status: 'pending' },
{ key: 'deploy', label: t('z.phase.deploy'), status: 'pending' },
{ key: 'handshake', label: t('z.phase.handshake'), status: 'pending' },
{ key: 'workspace', label: t('z.phase.workspace'), status: 'pending' }
]
const phases = kind === 'prepare'
? stages.slice(0, 3)
: stages.map((row, index) => {
if (index === 0 || index === 1) return { ...row, status: 'complete', times: { start: Date.now() - 1000, end: Date.now() } }
if (index === 2) return { ...row, status: 'active', times: { start: Date.now() } }
return row
})
update({
phase: 'running',
kind,
targetKind: options.targetKind || 'ssh',
title: kind === 'prepare' ? t('z.phase.deploy') : t('z.phase.create'),
device: options.device || '',
hostId: options.hostId || '',
path: options.path || '',
name: options.name || '',
jobId: '',
lines: [],
confirm: null,
phases,
result: null,
workspace: null,
error: '',
minimized: false,
startedAt: Date.now(),
endedAt: 0
})
return runToken
}
return {
get snapshot() { return state },
subscribe(fn) {
listeners.add(fn)
return () => listeners.delete(fn)
},
update,
reset() {
runToken += 1
stopTimer()
this.continuation = null
update({
phase: 'idle', kind: '', targetKind: 'ssh', title: '', device: '', hostId: '', path: '', name: '',
jobId: '', lines: [], confirm: null, phases: [], result: null, workspace: null, error: '',
minimized: false, startedAt: 0, endedAt: 0
})
},
minimize() { update({ minimized: true }) },
restore() { update({ minimized: false }) },
async startPrepare(host, options = {}) {
const token = begin('prepare', {
device: targetLabelFor(host),
targetKind: kindOfrow(host),
hostId: host.id,
path: options.path || host.defaultPath || '~'
})
try {
this.update({ title: t('z.phase.deploy') })
let probe = options.probe
if (!probe) {
const data = await api('POST', '/ssh-remote/hosts/test', { host: { id: host.id } })
if (token !== runToken) return
probe = data.probe || {}
}
update({
lines: [
`${t('z.connect')} ${targetLabelFor(host)}`,
`${probe.platform || ''} ${probe.arch || ''} · Node ${probe.node || '—'} · ${probe.latencyMs ?? '?'}ms`
]
})
setPhase('channel', 'complete')
setPhase('identify', 'active')
const runtime = await this.gateInstallIfNeeded(token, host)
if (runtime === 'gated') return
await this.runPrepareJob(token, host)
} catch (error) {
fail(token, error)
}
},
async gateInstallIfNeeded(token, host) {
const data = await api('POST', '/ssh-remote/hosts/runtime-check', { hostId: host.id })
if (token !== runToken) return 'gated'
const runtime = data.runtime || {}
setPhase('identify', 'complete')
if (runtime.present) return runtime
setPhase('deploy', 'active')
update({
phase: 'confirm-install',
confirm: {
target: targetLabelFor(host),
version: runtime.version || '',
installPath: runtime.installPath || '',
sizeBytes: runtime.sizeBytes ?? null,
mode: runtime.outdated ? 'update' : 'install',
fromVersion: runtime.installedVersion || ''
}
})
this.continuation = { token, host, run: () => this.runPrepareJob(token, host) }
return 'gated'
},
runPrepareJob(token, host) {
setPhase('deploy', 'active')
void (async () => {
const data = await api('POST', '/ssh-remote/hosts/prepare', { hostId: host.id })
if (token !== runToken) return
update({ jobId: data.jobId })
await pollJob(token, data.jobId)
})().catch((error) => fail(token, error))
},
confirmInstall() {
const pending = this.continuation
if (!pending || pending.token !== runToken) return
this.continuation = null
update({ phase: 'running', confirm: null })
pending.run()
},
cancelInstall() {
this.continuation = null
this.reset()
},
async startCreate(options = {}) {
const token = begin('create', options)
try {
const host = options.host || null
if (!host) throw new Error(t('common.hostNotFound'))
const runtime = await this.gateInstallIfNeeded(token, host)
if (runtime === 'gated') {
this.continuation = {
token,
host,
run: () => {
void (async () => {
const data = await api('POST', '/ssh-remote/workspaces/create', {
hostId: options.hostId,
remotePath: options.path,
name: options.name || undefined,
syncCredentials: options.syncCredentials !== false,
createIfMissing: options.createIfMissing !== false
})
if (token !== runToken) return
update({ jobId: data.jobId })
await pollJob(token, data.jobId)
})().catch((error) => fail(token, error))
}
}
return
}
const data = await api('POST', '/ssh-remote/workspaces/create', {
hostId: options.hostId,
remotePath: options.path,
name: options.name || undefined,
syncCredentials: options.syncCredentials !== false,
createIfMissing: options.createIfMissing !== false
})
if (token !== runToken) return
update({ jobId: data.jobId })
await pollJob(token, data.jobId)
} catch (error) {
fail(token, error)
}
}
}
})()
function useBackgroundFlow() {
const [snapshot, setSnapshot] = useState(backgroundFlow.snapshot)
useEffect(() => backgroundFlow.subscribe(() => setSnapshot({ ...backgroundFlow.snapshot })), [])
return snapshot
}
let dialogOpener = null
let dialogPending = false
let dialogResumeFlow = false
function setDialogOpener(opener) {
if (typeof opener !== 'function') {
dialogOpener = null
return () => {}
}
const current = opener
dialogOpener = current
if (dialogPending) {
dialogPending = false
current()
}
return () => {
if (dialogOpener === current) dialogOpener = null
}
}
function requestRemoteDialog(openPanel) {
if (dialogOpener) {
dialogResumeFlow = true
dialogOpener()
return true
}
if (typeof openPanel !== 'function') {
dialogResumeFlow = false
return false
}
dialogPending = true
dialogResumeFlow = true
openPanel()
return true
}
function JobModal({ jobId, title, onClose, onDone }) {
const { job, error } = useJob(jobId, onDone)
const log = job ? job.lines.join('\n') : ''
const state = job?.state || 'running'
return h(Modal, {
title: title || t('job.title'),
onClose,
wide: true,
footer: h('button', {
type: 'button',
className: 'rem-btn rem-btn-default',
onClick: onClose,
disabled: state === 'running'
}, t('job.close'))
},
h('div', { className: 'rem-conn-title-row' },
state === 'running' ? h(Spinner, { size: 14 }) : null,
h('span', null, state === 'running' ? t('job.running') : state === 'succeeded' ? t('job.succeeded') : t('job.failed'))
),
error ? h('div', { className: 'rem-error', style: { marginTop: 12 } }, h(Icon, { name: 'alert', size: 16 }), h('span', null, error)) : null,
job?.error ? h('div', { className: 'rem-error', style: { marginTop: 12 } }, h(Icon, { name: 'alert', size: 16 }), h('span', null, job.error)) : null,
h('pre', { className: 'rem-pre' }, log || t('panel.loading')),
h('div', { style: { marginTop: 10, display: 'flex', gap: 8 } },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost rem-btn-sm',
onClick: () => {
void copyText(log).catch(() => copyFailureNotice())
}
}, t('job.copyLog'))
)
)
}
let pausedWizard = null
const pausedListeners = new Set()
function setPausedWizard(value) {
pausedWizard = value
for (const fn of [...pausedListeners]) {
try { fn() } catch {   }
}
}
Object.assign(DICT.zh, {
'job.interrupted': '任务已中断（插件可能重新加载过），请重新执行'
})
Object.assign(DICT.en, {
'job.interrupted': 'The task was interrupted (the plugin may have reloaded). Run it again.'
})
Object.assign(DICT.zh, {
'health.title': '运行状态',
'health.uptime': '运行时长',
'health.load': '负载',
'health.loadCores': '{count} 核',
'health.memory': '内存',
'health.disk': '磁盘',
'health.usedOf': '已用 {used} / {total}',
'health.percent': '{value}%',
'health.sampledAt': '采样于 {time}',
'health.latency': '往返 {ms} ms',
'health.stale': '数据可能已过期',
'health.justNow': '刚刚',
'health.secondsAgo': '{count} 秒前',
'health.diskMount': '根分区 {mount}',
'service.stateLabel': '服务状态',
'service.targetVersion': '目标版本',
'service.checked': '最近检查',
'service.jobRunning': '正在进行：{title}',
'service.updateAvailable': '可更新到 {version}',
'service.logsNoProject': '还没有项目，暂不能查看日志',
'routes.title': '线路',
'routes.add': '添加线路',
'routes.emptyTitle': '还没有配置线路',
'routes.emptyHint': '添加一条备用线路后，连接失败时会按顺序自动切换。',
'routes.current': '当前',
'routes.setCurrent': '设为当前',
'routes.lastOk': '最近成功 {time}',
'routes.lastError': '最近失败 {time}',
'routes.never': '从未成功',
'routes.failCount': '失败 {count} 次',
'routes.sourceSshConfig': 'SSH config',
'routes.name': '名称',
'routes.address': '地址',
'routes.port': '端口',
'routes.username': '用户名',
'routes.priority': '优先级',
'routes.priorityHint': '数字越小越先尝试；未填写按 0 处理。',
'routes.namePlaceholder': '例如：备用专线',
'routes.addressPlaceholder': '10.0.0.5 或 host.example.com',
'routes.dialogHint': '线路只覆盖地址、端口和用户名；密码与密钥沿用设备凭据。',
'routes.addTitle': '添加线路',
'routes.editTitle': '编辑线路',
'routes.activateTitle': '设为当前线路？',
'routes.activateBody': '「{name}」（{target}）将在下次连接时使用；当前连接不会断开。',
'routes.activateConfirm': '设为当前',
'routes.activated': '已切换为当前线路，下次连接生效。',
'routes.reconnectNow': '立即重连',
'routes.removeTitle': '删除线路？',
'routes.removeBody': '将删除「{name}」（{target}）的本机配置，不影响设备上的服务与项目；下次重连生效。',
'routes.removeConfirm': '删除线路',
'routes.removeLastHint': '至少要保留一条线路；可以先添加新线路再删除。',
'routes.switchNote': '线路按顺序自动切换；只有超时、拒绝连接、DNS 失败会换线，密码或主机密钥错误会立即停止。',
'routes.loadFailed': '线路加载失败',
'routes.hostRequired': '请填写线路地址',
'routes.hostInvalid': '线路地址不能包含空格或控制字符',
'routes.hostTooLong': '线路地址不能超过 255 个字符',
'routes.usernameRequired': '请填写用户名',
'routes.usernameInvalid': '用户名不能包含空格、冒号或控制字符',
'routes.usernameTooLong': '用户名不能超过 64 个字符',
'routes.portInvalid': '端口必须是 1-65535 的整数',
'routes.priorityInvalid': '优先级必须是 0-999 的整数',
'routes.nameTooLong': '线路名称不能超过 64 个字符',
'routes.viaThrough': '经由 {name}',
'routes.viaMissing': '跳板已删除',
'routes.viaMissingHint': '这条线路的跳板设备已经不在了；把它改成直连，或重新选一个跳板。',
'routes.via': '跳板',
'routes.viaDirect': '直连',
'routes.viaHint': '选「直连」直接连接目标；或选一台设备，先连上它再转发到这条线路。',
'routes.jumpErrorTitle': '跳板「{name}」的问题',
'routes.jumpErrorNoName': '跳板的问题'
})
Object.assign(DICT.en, {
'health.title': 'Health',
'health.uptime': 'Uptime',
'health.load': 'Load',
'health.loadCores': '{count} cores',
'health.memory': 'Memory',
'health.disk': 'Disk',
'health.usedOf': '{used} of {total} used',
'health.percent': '{value}%',
'health.sampledAt': 'Sampled {time}',
'health.latency': 'Round trip {ms} ms',
'health.stale': 'Data may be stale',
'health.justNow': 'just now',
'health.secondsAgo': '{count}s ago',
'health.diskMount': 'Root {mount}',
'service.stateLabel': 'Service state',
'service.targetVersion': 'Target version',
'service.checked': 'Last checked',
'service.jobRunning': 'Running: {title}',
'service.updateAvailable': 'Update to {version}',
'service.logsNoProject': 'No project yet — logs are unavailable',
'routes.title': 'Routes',
'routes.add': 'Add route',
'routes.emptyTitle': 'No route configured',
'routes.emptyHint': 'Add a fallback route and a failed connection switches to it automatically, in order.',
'routes.current': 'Current',
'routes.setCurrent': 'Use this',
'routes.lastOk': 'Last success {time}',
'routes.lastError': 'Last error {time}',
'routes.never': 'Never succeeded',
'routes.failCount': '{count} failures',
'routes.sourceSshConfig': 'SSH config',
'routes.name': 'Name',
'routes.address': 'Host',
'routes.port': 'Port',
'routes.username': 'Username',
'routes.priority': 'Priority',
'routes.priorityHint': 'Lower numbers try first; empty means 0.',
'routes.namePlaceholder': 'e.g. backup line',
'routes.addressPlaceholder': '10.0.0.5 or host.example.com',
'routes.dialogHint': 'A route only overrides host, port and user; the device credentials are reused.',
'routes.addTitle': 'Add route',
'routes.editTitle': 'Edit route',
'routes.activateTitle': 'Use this route?',
'routes.activateBody': '"{name}" ({target}) is used by the next connection; the current connection stays open.',
'routes.activateConfirm': 'Use this route',
'routes.activated': 'Current route changed; it applies to the next connection.',
'routes.reconnectNow': 'Reconnect now',
'routes.removeTitle': 'Delete this route?',
'routes.removeBody': 'Removes "{name}" ({target}) from this machine; the service and projects on the device stay untouched. Applies after the next reconnect.',
'routes.removeConfirm': 'Delete route',
'routes.removeLastHint': 'Keep at least one route; add a new one before deleting this.',
'routes.switchNote': 'Routes switch automatically in order. Only timeouts, connection refusals and DNS failures switch; a wrong password or host key stops immediately.',
'routes.loadFailed': 'Could not load routes',
'routes.hostRequired': 'Enter the route host',
'routes.hostInvalid': 'The host must not contain spaces or control characters',
'routes.hostTooLong': 'The host must be 255 characters or less',
'routes.usernameRequired': 'Enter the username',
'routes.usernameInvalid': 'The username must not contain spaces, colons or control characters',
'routes.usernameTooLong': 'The username must be 64 characters or less',
'routes.portInvalid': 'The port must be an integer between 1 and 65535',
'routes.priorityInvalid': 'The priority must be an integer between 0 and 999',
'routes.nameTooLong': 'The route name must be 64 characters or less',
'routes.viaThrough': 'Via {name}',
'routes.viaMissing': 'Jump device deleted',
'routes.viaMissingHint': 'The jump device for this route is gone; make the route direct or pick another jump device.',
'routes.via': 'Jump device',
'routes.viaDirect': 'Direct',
'routes.viaHint': 'Direct connects straight to the target; a jump device connects first and forwards to this line.',
'routes.jumpErrorTitle': 'Problem with jump device "{name}"',
'routes.jumpErrorNoName': 'Problem with the jump device'
})
const HEALTH_REFRESH_MS = 10000
const HEALTH_SHARE_MS = 8000
const HEALTH_SPARK_POINTS = 60
function deviceOpsFailure(error) {
const source = error && typeof error === 'object' ? error : { message: String(error ?? '') }
const failure = {
code: String(source.code || ''),
message: String(source.message || '').trim() || t('common.unknownError'),
hint: String(source.hint || '')
}
if (String(source.hop || '') === 'jump') {
failure.hop = 'jump'
const hopDevice = source.hopDevice && typeof source.hopDevice === 'object' ? source.hopDevice : null
if (hopDevice) {
failure.hopDevice = {
id: String(hopDevice.id || ''),
name: String(hopDevice.name || ''),
address: String(hopDevice.address || '')
}
}
const causeCode = String(source.causeCode || source.cause?.code || '')
if (causeCode) failure.causeCode = causeCode
}
return failure
}
function deviceJumpFailureTitle(failure, route, hosts) {
if (String(failure?.hop || '') !== 'jump') return ''
const name = deviceJumpLabel(failure?.hopDevice)
|| deviceJumpLabel(deviceRouteJumpDevice(hosts, route))
return name
? t('routes.jumpErrorTitle', { name })
: t('routes.jumpErrorNoName')
}
function deviceJumpFailureCode(failure) {
if (String(failure?.hop || '') !== 'jump') return String(failure?.code || '')
return String(failure?.causeCode || failure?.code || '')
}
function deviceFailureRow(failure, { route = null, hosts = [], fallbackMessage = '', onRetry } = {}) {
if (!failure) return null
const title = deviceJumpFailureTitle(failure, route, hosts)
const message = title || failure.message || fallbackMessage
const detail = [title ? failure.message : '', failure.hint].filter(Boolean).join(' · ')
return h(ErrorRow, {
message,
detail: detail || undefined,
code: deviceJumpFailureCode(failure),
onRetry
})
}
function deviceOpsTargetVersion() {
try {
if (typeof panelStore === 'undefined' || typeof panelStore?.getSnapshot !== 'function') return ''
const data = panelStore.getSnapshot()?.data
const settings = data && typeof data === 'object' ? data.settings : null
return String(settings?.resolvedDshVersion || settings?.dshVersion || '')
} catch {
return ''
}
}
function deviceOpsVersionLabel(value) {
const text = String(value || '').trim().replace(/^v/iu, '')
return text ? `v${text}` : ''
}
function deviceOpsServiceState(host, workspaces) {
if (typeof panelServiceState === 'function') return panelServiceState(host, workspaces)
if (!host) return { state: 'unknown', tone: 'idle', label: t('panel.state.unknown') }
if (host.updating) return { state: 'installing', tone: 'progress', label: t('device.status.updating') }
if (host.serviceState === 'stopped') return { state: 'stopped', tone: 'warn', label: t('panel.state.stopped') }
if (host.serviceState === 'error' || host.connState === 'error') {
return { state: 'error', tone: 'error', label: t('panel.state.error') }
}
return { state: 'running', tone: 'success', label: t('panel.state.running') }
}
function deviceHealthUsage(part) {
const total = Number(part?.totalBytes)
const available = Number(part?.availableBytes)
const hasTotal = Number.isFinite(total) && total > 0
const hasAvailable = Number.isFinite(available) && available >= 0
if (!hasTotal) return { total: null, used: null, percent: null }
if (!hasAvailable) return { total, used: null, percent: null }
const used = Math.max(0, total - available)
const percent = Math.max(0, Math.min(100, Math.round((used / total) * 100)))
return { total, used, percent }
}
function deviceHealthTone(percent) {
if (!Number.isFinite(percent)) return ''
if (percent > 90) return 'error'
if (percent > 75) return 'warn'
return ''
}
function deviceHealthLoad(value) {
if (value === null || value === undefined || value === '') return '—'
const number = Number(value)
return Number.isFinite(number) ? number.toFixed(2) : '—'
}
function deviceHealthMetricsUrl(hostId, { fresh = false, minAgeMs = 0 } = {}) {
const id = encodeURIComponent(String(hostId || ''))
const share = Number(minAgeMs) > 0 ? `&minAgeMs=${Math.floor(Number(minAgeMs))}` : ''
return `/ssh-remote/hosts/metrics?id=${id}${fresh ? '&fresh=1' : ''}${share}`
}
const deviceHealthSpark = new Map()
const deviceHealthSampleAt = new Map()
function deviceHealthValues(hostId) {
if (!hostId) return []
const rows = deviceHealthSpark.get(hostId)
return Array.isArray(rows) ? rows.slice(-HEALTH_SPARK_POINTS) : []
}
function deviceHealthPush(hostId, sample) {
if (!hostId || !sample) return deviceHealthValues(hostId)
const at = String(sample.at || '')
if (at && deviceHealthSampleAt.get(hostId) === at) return deviceHealthValues(hostId)
if (at) deviceHealthSampleAt.set(hostId, at)
const usage = deviceHealthUsage(sample.memory)
const rows = deviceHealthValues(hostId)
rows.push(Number.isFinite(usage.percent) ? usage.percent : null)
while (rows.length > HEALTH_SPARK_POINTS) rows.shift()
deviceHealthSpark.set(hostId, rows)
return rows.slice()
}
function deviceHealthSegments(values) {
const rows = Array.isArray(values) ? values.slice(-HEALTH_SPARK_POINTS) : []
const total = rows.length
const lines = []
let run = []
rows.forEach((value, index) => {
if (Number.isFinite(value)) {
const x = 60 - (total - index)
const y = 20 - (Math.max(0, Math.min(100, value)) / 100) * 18
run.push(`${x.toFixed(0)},${y.toFixed(2)}`)
return
}
if (run.length) lines.push(run)
run = []
})
if (run.length) lines.push(run)
return lines.filter((points) => points.length >= 2).map((points) => points.join(' '))
}
function deviceHealthAgo(iso) {
const time = Date.parse(String(iso || ''))
if (!Number.isFinite(time)) return ''
const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000))
if (seconds < 5) return t('health.justNow')
if (seconds < 60) return t('health.secondsAgo', { count: String(seconds) })
return fmtRelative(iso) || t('health.justNow')
}
function deviceHealthSparkline(hostId, values, tone) {
return h('svg', {
className: 'sshR-health-spark',
viewBox: '0 0 60 20',
preserveAspectRatio: 'none',
'aria-hidden': 'true',
focusable: 'false'
},
deviceHealthSegments(values).map((points, index) => h('polyline', {
key: `${hostId}-${index}`,
className: 'sshR-health-spark-line',
'data-tone': tone || undefined,
points
}))
)
}
function HealthSection({ host } = {}) {
const hostId = host?.id || ''
const visible = useVisibility()
const [state, setState] = useState({ phase: 'loading', sample: null, error: null })
const [spark, setSpark] = useState(() => deviceHealthValues(hostId))
const ticket = useRef(0)
const applySample = useCallback((sample) => {
if (!sample) return
setSpark(deviceHealthPush(hostId, sample))
}, [hostId])
const load = useCallback(async ({ fresh = false, minAgeMs = 0 } = {}) => {
if (!hostId) return
const current = ticket.current + 1
ticket.current = current
try {
const data = await api('GET', deviceHealthMetricsUrl(hostId, { fresh, minAgeMs }))
if (ticket.current !== current) return
setState({ phase: 'ready', sample: data, error: null })
applySample(data)
} catch (failure) {
if (ticket.current !== current) return
setState((old) => ({
phase: old.sample ? 'ready' : 'failed',
sample: old.sample,
error: deviceOpsFailure(failure)
}))
}
}, [hostId, applySample])
useEffect(() => {
ticket.current += 1
setState({ phase: 'loading', sample: null, error: null })
setSpark(deviceHealthValues(hostId))
if (hostId) void load({ fresh: true, minAgeMs: HEALTH_SHARE_MS })
}, [hostId, load])
useEffect(() => {
if (!hostId || !visible) return undefined
const timer = window.setInterval(() => {
void load({ fresh: true, minAgeMs: HEALTH_SHARE_MS }).catch((error) => pollFailure(error, 'health'))
}, HEALTH_REFRESH_MS)
return () => window.clearInterval(timer)
}, [hostId, visible, load])
const sample = state.sample
const stale = Boolean(sample?.stale || (sample && state.error))
const memory = deviceHealthUsage(sample?.memory)
const disk = deviceHealthUsage(sample?.disk?.[0])
const diskMount = String(sample?.disk?.[0]?.mount || '')
const cpu = sample?.cpu || {}
const cpuCount = cpu.count !== null && cpu.count !== undefined && Number.isFinite(Number(cpu.count))
? Number(cpu.count)
: null
const loads = [cpu.load1, cpu.load5, cpu.load15]
const loadValue = loads.some((value) => value !== null && value !== undefined && Number.isFinite(Number(value)))
? loads.map((value) => deviceHealthLoad(value)).join(' / ')
: '—'
const usageText = (usage) => {
if (usage.total == null) return '—'
return t('health.usedOf', {
used: usage.used == null ? '—' : fmtBytes(usage.used),
total: fmtBytes(usage.total)
})
}
const memoryValue = usageText(memory)
const diskValue = usageText(disk)
const card = (key, label, value, caption, tone, extra) => h('div', {
key,
className: 'sshR-health-card',
'data-tone': tone || undefined
},
h('span', { className: 'sshR-health-label' }, label),
h('span', { className: 'sshR-health-value', title: value }, value),
caption ? h('span', { className: 'sshR-health-caption' }, caption) : null,
extra || null
)
return h('section', { className: 'sshR-section', 'aria-label': t('health.title') },
h('div', { className: 'sshR-section-head' },
h('h3', null, t('health.title')),
h('div', { className: 'sshR-row' },
stale ? h('span', { className: 'sshR-health-stale' },
h(StateDot, { tone: 'warn', size: 8 }),
t('health.stale')
) : null,
sample?.at ? h('span', { className: 'sshR-caption sshR-muted' },
t('health.sampledAt', { time: deviceHealthAgo(sample.at) })) : null,
sample && Number.isFinite(Number(sample.latencyMs))
? h('span', { className: 'sshR-caption sshR-muted' }, t('health.latency', { ms: String(Math.round(Number(sample.latencyMs))) }))
: null,
h(Btn, {
size: 'sm',
kind: 'outline',
loading: state.phase === 'loading',
title: t('common.refresh'),
icon: h(Icon, { name: 'rotate', size: 12 }),
onClick: () => { void load({ fresh: true }) }
}, t('common.refresh'))
)
),
h('div', { className: 'sshR-health-grid' },
card('uptime', t('health.uptime'),
sample && sample.uptimeSec !== null && sample.uptimeSec !== undefined && Number.isFinite(Number(sample.uptimeSec))
? fmtUptime(Number(sample.uptimeSec))
: '—',
''),
card('load', t('health.load'), loadValue,
Number.isFinite(cpuCount) && cpuCount > 0 ? t('health.loadCores', { count: String(cpuCount) }) : ''),
card('memory', t('health.memory'), memoryValue,
memory.percent != null ? t('health.percent', { value: String(memory.percent) }) : '',
deviceHealthTone(memory.percent),
memory.percent != null ? deviceHealthSparkline(hostId, spark, deviceHealthTone(memory.percent)) : null),
card('disk', t('health.disk'), diskValue,
disk.percent != null
? [t('health.percent', { value: String(disk.percent) }), diskMount ? t('health.diskMount', { mount: diskMount }) : ''].filter(Boolean).join(' · ')
: '',
deviceHealthTone(disk.percent))
),
state.error
? h(ErrorRow, {
message: state.error.message,
detail: state.error.hint,
code: state.error.code,
onRetry: () => { void load({ fresh: true }) }
})
: null,
stale && sample?.error
? h('p', { className: 'sshR-health-stale-note' }, String(sample.error))
: null
)
}
const DEVICE_SERVICE_CONFIRM = {
restart: {
title: 'device.restartRemoteServiceTitle',
description: 'device.restartRemoteServiceDescription',
confirm: 'device.restartRemoteService'
},
stop: {
title: 'device.stopRemoteServiceTitle',
description: 'device.stopRemoteServiceDescription',
confirm: 'device.stopRemoteService'
},
reinstall: {
title: 'device.reinstallRemoteServiceTitle',
description: 'device.reinstallRemoteServiceDescription',
confirm: 'device.reinstallRemoteServiceConfirm'
}
}
function ServiceSection({ host, workspaces = [], onChanged } = {}) {
const hostId = host?.id || ''
const projects = Array.isArray(workspaces) ? workspaces : []
const [confirm, setConfirm] = useState('')
const [busy, setBusy] = useState(false)
const [jobId, setJobId] = useState('')
const [error, setError] = useState(null)
const [logsOpen, setLogsOpen] = useState(false)
const target = deviceOpsTargetVersion()
const state = deviceOpsServiceState(host, projects)
const job = useJob(jobId, (finished) => {
setJobId('')
if (finished?.state === 'failed' || finished?.state === 'cancelled') {
setError({
code: String(finished?.errorCode || ''),
message: String(finished?.error || t('common.unknownError')),
hint: String(finished?.errorHint || '')
})
} else {
setError(null)
}
if (typeof onChanged === 'function') onChanged()
})
const running = Boolean(jobId)
const progressLine = job.job?.lines?.length ? String(job.job.lines[job.job.lines.length - 1]) : ''
const runningTitle = String(job.job?.title || '')
const run = async (op) => {
if (!hostId || busy || running) return
setConfirm('')
setBusy(true)
setError(null)
try {
const body = { id: hostId, op }
if (op === 'reinstall' && target) body.version = target
const result = await api('POST', '/ssh-remote/hosts/action', body)
if (result?.jobId) setJobId(String(result.jobId))
else if (typeof onChanged === 'function') onChanged()
} catch (failure) {
setError(deviceOpsFailure(failure))
} finally {
setBusy(false)
}
}
const confirmSpec = confirm ? DEVICE_SERVICE_CONFIRM[confirm] : null
const confirmModal = confirmSpec
? h(Modal, {
title: t(confirmSpec.title),
onClose: () => setConfirm(''),
footer: [
h(Btn, { key: 'cancel', kind: 'outline', onClick: () => setConfirm('') }, t('common.cancel')),
h(Btn, { key: 'ok', kind: 'primary', onClick: () => { void run(confirm) } }, t(confirmSpec.confirm))
]
},
h('p', { className: 'sshR-device-dialog-text' },
t(confirmSpec.description, {
source: String(host?.name || host?.host || ''),
version: target ? deviceOpsVersionLabel(target) : t('device.infoUnavailable')
})
)
)
: null
const versionValue = host?.runtimeVersion ? deviceOpsVersionLabel(host.runtimeVersion) : '—'
const targetValue = target ? deviceOpsVersionLabel(target) : '—'
const updateAvailable = Boolean(target && host?.runtimeVersion && String(target) !== String(host.runtimeVersion))
const versionTag = updateAvailable
? h(Tag, { tone: 'warn' }, t('service.updateAvailable', { version: targetValue }))
: null
const hostError = host?.connError && (host.connState === 'error' || host.serviceState === 'error')
? { code: '', message: String(host.connError), hint: '' }
: null
const shownError = error || hostError
return h('section', { className: 'sshR-section', 'aria-label': t('panel.service') },
h('div', { className: 'sshR-section-head' },
h('h3', null, t('panel.service')),
h('div', { className: 'sshR-row' },
h(Btn, {
size: 'sm',
kind: 'outline',
loading: busy || running,
disabled: !hostId,
onClick: () => setConfirm('restart')
}, t('device.restartRemoteService')),
h(Btn, {
size: 'sm',
kind: 'outline',
loading: busy || running,
disabled: !hostId,
onClick: () => setConfirm('stop')
}, t('device.stopRemoteService')),
h(Btn, {
size: 'sm',
kind: 'outline',
loading: busy || running,
disabled: !hostId,
onClick: () => setConfirm('reinstall')
}, target ? t('device.updateNow', { version: targetValue }) : t('device.reinstallRemoteService')),
h(Btn, {
size: 'sm',
kind: 'outline',
disabled: !projects.length,
title: projects.length ? '' : t('service.logsNoProject'),
onClick: () => setLogsOpen(true)
}, t('panel.viewLogs'))
)
),
h('div', { className: 'sshR-device-grid' },
h('div', { className: 'sshR-device-field' },
h('span', { className: 'sshR-device-label' }, t('service.stateLabel')),
h('span', { className: 'sshR-device-value sshR-row' },
h(StateDot, { tone: state.tone, size: 8 }),
h('span', null, state.label)
)
),
h('div', { className: 'sshR-device-field' },
h('span', { className: 'sshR-device-label' }, t('device.version')),
h('span', { className: 'sshR-device-value sshR-row' },
h('span', { className: 'sshR-mono' }, versionValue),
versionTag
)
),
h('div', { className: 'sshR-device-field' },
h('span', { className: 'sshR-device-label' }, t('service.targetVersion')),
h('span', { className: 'sshR-device-value sshR-mono' }, targetValue)
),
h('div', { className: 'sshR-device-field' },
h('span', { className: 'sshR-device-label' }, t('service.checked')),
h('span', { className: 'sshR-device-value' },
host?.connCheckedAt ? fmtRelative(host.connCheckedAt) : '—')
)
),
running
? h('div', { className: 'sshR-device-progress', role: 'status', 'aria-live': 'polite' },
h(Spinner, { size: 14 }),
h('span', { className: 'sshR-device-progress-text' },
t('service.jobRunning', { title: runningTitle || t('panel.loading') })),
progressLine ? h('span', { className: 'sshR-device-progress-line sshR-truncate', title: progressLine }, progressLine) : null
)
: null,
shownError
? h(ErrorRow, {
message: shownError.message,
detail: shownError.hint,
code: shownError.code
})
: null,
confirmModal,
logsOpen && typeof DiagnosticsDialog === 'function'
? h(DiagnosticsDialog, { host, onClose: () => setLogsOpen(false) })
: null
)
}
function deviceRouteTarget(route) {
if (!route) return ''
const host = String(route.host || '')
if (!host) return ''
const username = String(route.username || '')
const port = Number(route.port) || 22
return `${username ? `${username}@` : ''}${host}:${port}`
}
function deviceJumpLabel(target) {
if (!target || typeof target !== 'object') return ''
const name = String(target.name || '').trim()
if (name) return name
const address = String(target.address || target.host || '').trim()
if (address) return address
return String(target.id || '').trim()
}
function deviceRouteJumpDevice(hosts, route) {
const deviceId = String(route?.via?.deviceId || '').trim()
if (!deviceId) return null
const list = Array.isArray(hosts) ? hosts : []
return list.find((entry) => String(entry?.id || '') === deviceId) || null
}
function deviceJumpCandidates(hosts, ownHostId) {
const list = Array.isArray(hosts) ? hosts : []
const own = String(ownHostId || '')
return list.filter((entry) => {
if (!entry || typeof entry !== 'object') return false
if (entry.kind !== 'ssh') return false
return !own || String(entry.id || '') !== own
})
}
function deviceJumpSelectOptions(hosts, ownHostId, currentVia) {
const options = [{ value: '', label: t('routes.viaDirect') }]
for (const entry of deviceJumpCandidates(hosts, ownHostId)) {
options.push({ value: String(entry.id || ''), label: deviceJumpLabel(entry) })
}
const current = String(currentVia || '')
if (current && !options.some((option) => option.value === current)) {
options.push({ value: current, label: t('routes.viaMissing') })
}
return options
}
function deviceRouteFormError(form) {
const host = String(form.host || '').trim()
if (!host) return t('routes.hostRequired')
if (host.length > 255) return t('routes.hostTooLong')
if (/[\s\u0000-\u001f\u007f]/u.test(host)) return t('routes.hostInvalid')
const username = String(form.username || '').trim()
if (!username) return t('routes.usernameRequired')
if (username.length > 64) return t('routes.usernameTooLong')
if (/[\s\u0000-\u001f\u007f:]/u.test(username)) return t('routes.usernameInvalid')
const port = Number(form.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) return t('routes.portInvalid')
const priority = Number(form.priority === '' ? 0 : form.priority)
if (!Number.isInteger(priority) || priority < 0 || priority > 999) return t('routes.priorityInvalid')
if (String(form.name || '').trim().length > 64) return t('routes.nameTooLong')
return ''
}
function RouteFormDialog({ host, route = null, onClose, onSave } = {}) {
const editing = Boolean(route?.id)
const snapshot = usePanelSnapshot()
const allHosts = panelDataOf(snapshot).hosts
const [form, setForm] = useState(() => ({
name: String(route?.name || ''),
host: String(route?.host || ''),
port: String(route?.port || host?.port || 22),
username: String(route?.username || host?.username || ''),
priority: String(route?.priority != null ? route.priority : 10),
via: String(route?.via?.deviceId || '')
}))
const [error, setError] = useState(null)
const [busy, setBusy] = useState(false)
const update = (key) => (value) => setForm((old) => ({ ...old, [key]: value }))
const jumpOptions = useMemo(
() => deviceJumpSelectOptions(allHosts, host?.id, form.via),
[allHosts, host?.id, form.via]
)
const submit = async () => {
const message = deviceRouteFormError(form)
if (message) {
setError({ code: '', message, hint: '' })
return
}
setBusy(true)
setError(null)
try {
const result = await onSave({
id: route?.id,
name: String(form.name || '').trim(),
host: String(form.host || '').trim(),
port: Number(form.port),
username: String(form.username || '').trim(),
priority: form.priority === '' ? 0 : Number(form.priority),
via: form.via ? { deviceId: form.via } : null
})
if (result !== false) onClose?.()
} catch (failure) {
setError(deviceOpsFailure(failure))
} finally {
setBusy(false)
}
}
return h(Modal, {
title: editing ? t('routes.editTitle') : t('routes.addTitle'),
onClose,
footer: [
h(Btn, { key: 'cancel', kind: 'outline', onClick: onClose }, t('common.cancel')),
h(Btn, { key: 'save', kind: 'primary', loading: busy, onClick: () => { void submit() } }, t('common.save'))
]
},
h('div', { className: 'sshR-device-form' },
h(Field, { label: t('routes.name') },
h(Input, {
value: form.name,
placeholder: t('routes.namePlaceholder'),
onChange: update('name')
})),
h(Field, { label: t('routes.address') },
h(Input, {
value: form.host,
placeholder: t('routes.addressPlaceholder'),
onChange: update('host')
})),
h(Field, { label: t('routes.port') },
h(Input, { value: form.port, inputMode: 'numeric', onChange: update('port') })),
h(Field, { label: t('routes.username') },
h(Input, { value: form.username, onChange: update('username') })),
h(Field, { label: t('routes.priority'), hint: t('routes.priorityHint') },
h(Input, { value: form.priority, inputMode: 'numeric', onChange: update('priority') })),
h(Field, { label: t('routes.via'), hint: t('routes.viaHint') },
h(Select, {
value: form.via,
options: jumpOptions,
onChange: update('via')
}))
),
h('p', { className: 'sshR-device-dialog-text' }, t('routes.dialogHint')),
deviceFailureRow(error, { route, hosts: allHosts })
)
}
function RoutesSection({ host, onChanged } = {}) {
const hostId = host?.id || ''
const snapshot = usePanelSnapshot()
const allHosts = panelDataOf(snapshot).hosts
const [state, setState] = useState({ phase: 'loading', routes: [], activeRouteId: '', error: null })
const [dialog, setDialog] = useState(null)
const [busy, setBusy] = useState(false)
const [actionError, setActionError] = useState(null)
const [notice, setNotice] = useState(null)
const [reconnecting, setReconnecting] = useState(false)
const ticket = useRef(0)
const lastStamp = useRef('')
const load = useCallback(async () => {
if (!hostId) {
setState({ phase: 'ready', routes: [], activeRouteId: '', error: null })
return
}
const current = ticket.current + 1
ticket.current = current
try {
const data = await api('GET', `/ssh-remote/hosts/routes?hostId=${encodeURIComponent(hostId)}`)
if (ticket.current !== current) return
setState({
phase: 'ready',
routes: Array.isArray(data.routes) ? data.routes : [],
activeRouteId: String(data.activeRouteId || ''),
error: null
})
} catch (failure) {
if (ticket.current !== current) return
setState((old) => ({
phase: old.routes.length ? 'ready' : 'failed',
routes: old.routes,
activeRouteId: old.activeRouteId,
error: deviceOpsFailure(failure)
}))
}
}, [hostId])
useEffect(() => {
ticket.current += 1
lastStamp.current = String(host?.updatedAt || '')
setState({ phase: 'loading', routes: [], activeRouteId: '', error: null })
setDialog(null)
setActionError(null)
setNotice(null)
if (hostId) void load()
}, [hostId, load])
const stamp = String(host?.updatedAt || '')
useEffect(() => {
if (!hostId || !stamp || lastStamp.current === stamp) return
lastStamp.current = stamp
void load()
}, [hostId, stamp, load])
const reloadBrand = () => { void load() }
const applyRoutes = (result) => {
setState({
phase: 'ready',
routes: Array.isArray(result?.routes) ? result.routes : [],
activeRouteId: String(result?.activeRouteId || ''),
error: null
})
}
const postRoute = async (op, route) => {
const result = await api('POST', '/ssh-remote/hosts/routes', { hostId, op, route })
applyRoutes(result)
if (typeof onChanged === 'function') onChanged()
return result
}
const saveRoute = async (payload) => {
if (!hostId) return false
try {
await postRoute(dialog?.mode === 'edit' && payload.id ? 'update' : 'add', payload)
return true
} catch (failure) {
const info = deviceOpsFailure(failure)
const carries = info.hop === 'jump'
throw Object.assign(new Error(info.message), {
code: info.code,
hint: info.hint,
...(carries ? { hop: info.hop, hopDevice: info.hopDevice, causeCode: info.causeCode } : {})
})
}
}
const runRoute = async (op, route) => {
if (!hostId || busy) return false
setBusy(true)
setActionError(null)
try {
await postRoute(op, route)
return true
} catch (failure) {
setActionError({ ...deviceOpsFailure(failure), routeId: String(route?.id || '') })
return false
} finally {
setBusy(false)
}
}
const reconnect = async () => {
if (!hostId || reconnecting) return
setReconnecting(true)
setActionError(null)
try {
await api('POST', '/ssh-remote/hosts/action', { id: hostId, op: 'reconnect' })
setNotice(null)
if (typeof onChanged === 'function') onChanged()
} catch (failure) {
setActionError(deviceOpsFailure(failure))
} finally {
setReconnecting(false)
}
}
const routes = state.routes
const activeId = state.activeRouteId
const lastRoute = routes.length <= 1
const row = (route) => {
const active = route.id === activeId
const failCount = Math.max(0, Number(route.failCount) || 0)
const target = deviceRouteTarget(route)
const jumpDevice = deviceRouteJumpDevice(allHosts, route)
const jumpNode = route.via?.deviceId
? h('span', {
className: jumpDevice ? undefined : 'sshR-device-route-fail',
title: jumpDevice
? deviceJumpLabel(jumpDevice)
: t('routes.viaMissingHint')
}, jumpDevice
? t('routes.viaThrough', { name: deviceJumpLabel(jumpDevice) })
: t('routes.viaMissing'))
: null
return h('li', {
key: route.id,
className: 'sshR-device-route',
'data-current': active ? 'true' : undefined
},
h('div', { className: 'sshR-device-route-main' },
h('div', { className: 'sshR-row' },
h('span', { className: 'sshR-device-route-name sshR-truncate', title: String(route.name || route.id) },
String(route.name || route.id)),
active ? h(Tag, { tone: 'brand' }, t('routes.current')) : null,
route.source === 'ssh-config' ? h(Tag, { tone: 'neutral' }, t('routes.sourceSshConfig')) : null
),
h('span', { className: 'sshR-device-route-addr sshR-mono sshR-truncate', title: target }, target || '—'),
h('span', { className: 'sshR-device-route-meta sshR-caption' },
h('span', null, route.lastOkAt
? t('routes.lastOk', { time: fmtRelative(route.lastOkAt) || t('routes.never') })
: t('routes.never')),
failCount > 0
? h('span', { className: 'sshR-device-route-fail' }, t('routes.failCount', { count: String(failCount) }))
: null,
route.lastErrorAt
? h('span', { className: 'sshR-device-route-fail' },
t('routes.lastError', { time: fmtRelative(route.lastErrorAt) || t('routes.never') }))
: null,
jumpNode
)
),
h('div', { className: 'sshR-device-route-actions' },
h(Btn, {
size: 'sm',
kind: 'outline',
disabled: active || busy || !hostId,
onClick: () => setDialog({ mode: 'activate', route })
}, active ? t('routes.current') : t('routes.setCurrent')),
h(IconBtn, {
name: 'edit',
size: 12,
title: t('common.edit'),
disabled: busy || !hostId,
onClick: () => setDialog({ mode: 'edit', route })
}),
h(IconBtn, {
name: 'trash',
size: 12,
title: lastRoute ? t('routes.removeLastHint') : t('common.delete'),
disabled: busy || lastRoute || !hostId,
onClick: () => setDialog({ mode: 'remove', route })
})
)
)
}
const formDialog = dialog && (dialog.mode === 'add' || dialog.mode === 'edit')
? h(RouteFormDialog, {
key: `route-form-${dialog.mode}-${dialog.route?.id || 'new'}`,
host,
route: dialog.route || null,
onClose: () => setDialog(null),
onSave: saveRoute
})
: null
const activateDialog = dialog?.mode === 'activate'
? h(Modal, {
title: t('routes.activateTitle'),
onClose: () => setDialog(null),
footer: [
h(Btn, { key: 'cancel', kind: 'outline', onClick: () => setDialog(null) }, t('common.cancel')),
h(Btn, {
key: 'ok',
kind: 'primary',
loading: busy,
onClick: async () => {
const done = await runRoute('activate', { id: dialog.route?.id })
if (!done) return
setDialog(null)
setNotice({ text: t('routes.activated') })
}
}, t('routes.activateConfirm'))
]
},
h('p', { className: 'sshR-device-dialog-text' },
t('routes.activateBody', {
name: String(dialog.route?.name || dialog.route?.id || ''),
target: deviceRouteTarget(dialog.route)
})),
deviceFailureRow(actionError, { route: dialog.route || null, hosts: allHosts })
)
: null
const removeDialog = dialog?.mode === 'remove'
? h(Modal, {
title: t('routes.removeTitle'),
onClose: () => setDialog(null),
footer: [
h(Btn, { key: 'cancel', kind: 'outline', onClick: () => setDialog(null) }, t('common.cancel')),
h(Btn, {
key: 'ok',
kind: 'danger',
loading: busy,
onClick: async () => {
const done = await runRoute('remove', { id: dialog.route?.id })
if (done) setDialog(null)
}
}, t('routes.removeConfirm'))
]
},
h('p', { className: 'sshR-device-dialog-text' },
t('routes.removeBody', {
name: String(dialog.route?.name || dialog.route?.id || ''),
target: deviceRouteTarget(dialog.route)
})),
deviceFailureRow(actionError, { route: dialog.route || null, hosts: allHosts })
)
: null
const head = h('div', { className: 'sshR-section-head' },
h('h3', null, t('routes.title')),
h('div', { className: 'sshR-row' },
h(Btn, {
size: 'sm',
kind: 'primary',
disabled: !hostId || busy,
icon: h(Icon, { name: 'plus', size: 12 }),
onClick: () => setDialog({ mode: 'add', route: null })
}, t('routes.add'))
)
)
const note = h('p', { className: 'sshR-device-note' }, t('routes.switchNote'))
if (state.phase === 'loading') {
return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
head,
h('div', { className: 'sshR-panel-loading' }, h(Spinner, { size: 16 }), h('span', null, t('panel.loading')))
)
}
if (state.phase === 'failed') {
return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
head,
deviceFailureRow(state.error, {
hosts: allHosts,
fallbackMessage: t('routes.loadFailed'),
onRetry: reloadBrand
})
)
}
if (!routes.length) {
return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
head,
h(EmptyState, {
title: t('routes.emptyTitle'),
hint: t('routes.emptyHint'),
action: h(Btn, {
size: 'sm',
kind: 'primary',
disabled: !hostId || busy,
onClick: () => setDialog({ mode: 'add', route: null })
}, t('routes.add'))
}),
note
)
}
return h('section', { className: 'sshR-section', 'aria-label': t('routes.title') },
head,
h('ul', { className: 'sshR-device-route-list', role: 'list' }, routes.map(row)),
notice
? h('div', { className: 'sshR-device-notice', role: 'status', 'aria-live': 'polite' },
h(StateDot, { tone: 'success', size: 8 }),
h('span', { className: 'sshR-device-notice-text' }, notice.text),
h(Btn, {
size: 'sm',
kind: 'outline',
loading: reconnecting,
onClick: () => { void reconnect() }
}, t('routes.reconnectNow'))
)
: null,
actionError && !dialog
? deviceFailureRow(actionError, {
route: routes.find((entry) => entry.id === actionError.routeId) || null,
hosts: allHosts
})
: null,
note,
formDialog,
activateDialog,
removeDialog
)
}
Object.assign(DICT.zh, {
'panel.presence.connecting': '连接中',
'panel.presence.connected': '已连接',
'panel.presence.deploying': '部署中',
'panel.presence.running': '运行中',
'panel.presence.reconnecting': '重连中',
'panel.presence.disconnected': '已断开',
'panel.presence.unconnected': '未连接',
'panel.summary': '{devices} 台设备 · {projects} 个工作区',
'panel.summaryAttention': '{count} 个需要处理',
'panel.summaryEmpty': '还没有设备',
'panel.searchPlaceholder': '搜索设备名、地址或工作区',
'panel.searchLabel': '搜索设备',
'panel.searchClear': '清除搜索',
'panel.noMatch': '没有匹配「{query}」的设备',
'panel.sortLabel': '排序方式',
'panel.sort.attention': '需要处理优先',
'panel.sort.name': '名称',
'panel.sort.recent': '最近在线',
'panel.sort.projects': '工作区数',
'panel.defaultTag': '默认',
'panel.routesCount': '{count} 条线路',
'panel.neverOnline': '从未在线',
'panel.attentionTitle': '需要处理',
'panel.attentionMore': '还有 {count} 个',
'panel.attentionLess': '收起',
'panel.attention.reason.connectFailed': '连接失败',
'panel.attention.reason.serviceError': '服务异常',
'panel.attention.reason.installing': '正在安装远端服务',
'panel.attention.reason.connecting': '正在连接',
'panel.attention.reason.stopped': '远端服务已停止',
'panel.attention.reason.outdated': '远端服务版本落后',
'panel.attention.action.retry': '重试连接',
'panel.attention.action.logs': '查看日志',
'panel.attention.action.update': '更新服务',
'panel.attention.action.reconnect': '重新连接',
'panel.attention.action.view': '查看详情',
'panel.fields.projects': '工作区',
'panel.fields.service': '服务',
'panel.fields.version': '版本',
'panel.service.running': '运行中',
'panel.service.stopped': '已停止',
'panel.service.error': '异常',
'panel.service.installing': '安装中',
'panel.service.unknown': '未知',
'panel.version.update': '需更新 {from}→{to}',
'panel.emptyTitle': '还没有远程设备',
'panel.emptyHint': '可以先添加一台机器，或者从 ~/.ssh/config 导入已有配置。',
'panel.emptyCreate': '新建连接',
'panel.emptyImport': '从 SSH config 导入',
'panel.knownHosts': '已知主机',
'panel.knownHostsCount': '已知主机 ({count})',
'panel.knownHostsUnavailable': '已知主机列表尚未就绪，稍后再试',
'panel.settings': '设置',
'panel.refreshTitle': '刷新设备列表',
'panel.loading': '正在连接本机服务…',
'panel.loadFailed': '无法连接本机服务',
'panel.viewLogs': '查看日志',
'panel.prefsTitle': '设备页偏好',
'panel.detail.back': '返回设备列表',
'panel.detail.notFound': '设备已不存在',
'panel.detail.notFoundHint': '它可能已在本机被删除，返回列表刷新即可。',
'panel.detail.openTerminal': '打开终端',
'panel.section.health': '健康',
'panel.section.projects': '工作区',
'panel.section.forwards': '端口转发',
'panel.section.service': '服务',
'panel.section.routes': '线路',
'panel.section.danger': '危险操作',
'panel.section.unavailable': '{name}区块尚未就绪',
'panel.projects.empty': '还没有工作区',
'panel.projects.emptyHint': '在设备上打开一个目录后，它会作为工作区出现在这里。',
'panel.projects.open': '打开',
'panel.projects.terminal': '终端',
'panel.projects.more': '工作区操作',
'panel.projects.rename': '重命名',
'panel.projects.renameTitle': '重命名工作区',
'panel.projects.renameLabel': '工作区名称',
'panel.projects.pin': '置顶',
'panel.projects.unpin': '取消置顶',
'panel.projects.hide': '从侧栏隐藏',
'panel.projects.reveal': '在侧栏显示',
'panel.projects.remove': '删除本地记录',
'panel.projects.removeTitle': '删除工作区？',
'panel.projects.removeBody': '只删除本机记录，不删除 {device} 上的工作区文件。',
'panel.projects.never': '未打开过',
'panel.projects.lastOpened': '最近打开 {time}',
'panel.danger.title': '危险操作',
'panel.danger.description': '删除只清除本机记录与信任的主机密钥指纹，不会删除远端服务、工作区和文件；下次连接需要重新确认主机密钥指纹。',
'panel.danger.delete': '删除设备',
'panel.terminalUnavailable': '终端功能尚未就绪',
'panel.filesUnavailable': '文件浏览功能尚未就绪',
'panel.importUnavailable': '导入功能尚未就绪',
'panel.copyDone': '已复制',
'panel.list.label': '设备列表',
'error.stage.label': '阶段：{stage}',
'error.stage.ssh.network': '网络连接',
'error.stage.ssh.auth': '身份验证',
'error.stage.ssh.hostkey': '主机密钥校验',
'error.stage.remote.deploy': '部署远端服务',
'error.stage.remote.runtime': '远端运行时',
'error.stage.bridge.protocol': '桥接协议',
'error.stage.bridge.disconnected': '桥接连接',
'error.stage.workspace.anchor-missing': '工作区目录',
'error.stage.file': '文件操作',
'error.stage.forward': '端口转发',
'error.action.label': '下一步：{action}',
'error.action.retry': '重试',
'error.action.editCredentials': '修改连接凭据',
'error.action.editJump': '修改跳板设置',
'error.action.reviewHostKey': '核对主机密钥'
})
Object.assign(DICT.en, {
'panel.presence.connecting': 'Connecting',
'panel.presence.connected': 'Connected',
'panel.presence.deploying': 'Deploying',
'panel.presence.running': 'Running',
'panel.presence.reconnecting': 'Reconnecting',
'panel.presence.disconnected': 'Disconnected',
'panel.presence.unconnected': 'Not connected',
'panel.summary': '{devices} devices · {projects} workspaces',
'panel.summaryAttention': '{count} need attention',
'panel.summaryEmpty': 'No devices yet',
'panel.searchPlaceholder': 'Search devices, addresses or workspaces',
'panel.searchLabel': 'Search devices',
'panel.searchClear': 'Clear search',
'panel.noMatch': 'No device matches “{query}”',
'panel.sortLabel': 'Sort by',
'panel.sort.attention': 'Needs attention first',
'panel.sort.name': 'Name',
'panel.sort.recent': 'Last online',
'panel.sort.projects': 'Workspace count',
'panel.defaultTag': 'Default',
'panel.routesCount': '{count} routes',
'panel.neverOnline': 'Never online',
'panel.attentionTitle': 'Needs attention',
'panel.attentionMore': '{count} more',
'panel.attentionLess': 'Show less',
'panel.attention.reason.connectFailed': 'Connection failed',
'panel.attention.reason.serviceError': 'Service error',
'panel.attention.reason.installing': 'Installing remote service',
'panel.attention.reason.connecting': 'Connecting',
'panel.attention.reason.stopped': 'Remote service stopped',
'panel.attention.reason.outdated': 'Remote service is outdated',
'panel.attention.action.retry': 'Retry connection',
'panel.attention.action.logs': 'View logs',
'panel.attention.action.update': 'Update service',
'panel.attention.action.reconnect': 'Reconnect',
'panel.attention.action.view': 'View details',
'panel.fields.projects': 'Workspaces',
'panel.fields.service': 'Service',
'panel.fields.version': 'Version',
'panel.service.running': 'Running',
'panel.service.stopped': 'Stopped',
'panel.service.error': 'Error',
'panel.service.installing': 'Installing',
'panel.service.unknown': 'Unknown',
'panel.version.update': 'Update {from}→{to}',
'panel.emptyTitle': 'No remote devices yet',
'panel.emptyHint': 'Add a machine, or import existing entries from ~/.ssh/config.',
'panel.emptyCreate': 'New connection',
'panel.emptyImport': 'Import from SSH config',
'panel.knownHosts': 'Known hosts',
'panel.knownHostsCount': 'Known hosts ({count})',
'panel.knownHostsUnavailable': 'The known hosts list is not ready yet; try again later.',
'panel.settings': 'Settings',
'panel.refreshTitle': 'Refresh the device list',
'panel.loading': 'Connecting to the local plugin service…',
'panel.loadFailed': 'Cannot reach the local plugin service',
'panel.viewLogs': 'View logs',
'panel.prefsTitle': 'Device page preferences',
'panel.detail.back': 'Back to device list',
'panel.detail.notFound': 'This device is gone',
'panel.detail.notFoundHint': 'It may have been deleted on this machine — go back to the list and refresh.',
'panel.detail.openTerminal': 'Open terminal',
'panel.section.health': 'Health',
'panel.section.projects': 'Workspaces',
'panel.section.forwards': 'Port forwards',
'panel.section.service': 'Service',
'panel.section.routes': 'Routes',
'panel.section.danger': 'Danger zone',
'panel.section.unavailable': 'The {name} section is not ready yet',
'panel.projects.empty': 'No workspaces yet',
'panel.projects.emptyHint': 'Open a folder on this device and it shows up here as a workspace.',
'panel.projects.open': 'Open',
'panel.projects.terminal': 'Terminal',
'panel.projects.more': 'Workspace actions',
'panel.projects.rename': 'Rename',
'panel.projects.renameTitle': 'Rename workspace',
'panel.projects.renameLabel': 'Workspace name',
'panel.projects.pin': 'Pin',
'panel.projects.unpin': 'Unpin',
'panel.projects.hide': 'Hide from sidebar',
'panel.projects.reveal': 'Show in sidebar',
'panel.projects.remove': 'Delete local record',
'panel.projects.removeTitle': 'Delete workspace?',
'panel.projects.removeBody': 'Only the local record is removed; files on {device} stay untouched.',
'panel.projects.never': 'Never opened',
'panel.projects.lastOpened': 'Opened {time}',
'panel.danger.title': 'Danger zone',
'panel.danger.description': 'Deleting removes the local record and the trusted host key fingerprint only; the remote service, workspaces and files stay untouched. The host key is confirmed again on the next connection.',
'panel.danger.delete': 'Delete device',
'panel.terminalUnavailable': 'The terminal is not ready yet',
'panel.filesUnavailable': 'The file browser is not ready yet',
'panel.importUnavailable': 'Import is not ready yet',
'panel.copyDone': 'Copied',
'panel.list.label': 'Device list',
'error.stage.label': 'Stage: {stage}',
'error.stage.ssh.network': 'network',
'error.stage.ssh.auth': 'authentication',
'error.stage.ssh.hostkey': 'host key check',
'error.stage.remote.deploy': 'remote deploy',
'error.stage.remote.runtime': 'remote runtime',
'error.stage.bridge.protocol': 'bridge protocol',
'error.stage.bridge.disconnected': 'bridge connection',
'error.stage.workspace.anchor-missing': 'workspace folder',
'error.stage.file': 'file',
'error.stage.forward': 'port forwarding',
'error.action.label': 'Next: {action}',
'error.action.retry': 'retry',
'error.action.editCredentials': 'edit credentials',
'error.action.editJump': 'edit jump settings',
'error.action.reviewHostKey': 'review the host key'
})
const PANEL_POLL_FALLBACK_MS = 5000
const PANEL_REFRESH_THROTTLE_MS = 800
const PANEL_VISIBILITY_HEARTBEAT_MS = 30000
const PANEL_SORT_KEYS = ['attention', 'name', 'recent', 'projects']
const PANEL_ATTENTION_LIMIT = 4
function panelErrorOf(error) {
const source = error && typeof error === 'object' ? error : { message: String(error ?? '') }
const message = String(source.message || '').trim() || t('common.unknownError')
return {
code: String(source.code || ''),
message,
hint: String(source.hint || ''),
retryable: source.retryable !== false,
stage: errorStageOf(source),
action: errorActionOf(source)
}
}
const SSH_ERROR_STAGE_RE = /^(?:ssh\/(?:network|auth|hostkey)|remote\/(?:deploy|runtime)|bridge\/(?:protocol|disconnected)|workspace\/anchor-missing|(?:file|forward)\/[a-z][a-z0-9-]*)$/u
const SSH_ERROR_ACTION_RE = /^[a-z][a-z0-9-]{0,39}$/u
const SSH_ERROR_ACTION_KEYS = {
retry: 'error.action.retry',
'edit-credentials': 'error.action.editCredentials',
'edit-jump': 'error.action.editJump',
'review-host-key': 'error.action.reviewHostKey'
}
function errorStageOf(error) {
const value = error && typeof error === 'object' ? String(error.stage || '').trim() : ''
return SSH_ERROR_STAGE_RE.test(value) ? value : ''
}
function errorActionOf(error) {
const value = error && typeof error === 'object' ? String(error.action || '').trim() : ''
return SSH_ERROR_ACTION_RE.test(value) ? value : ''
}
function errorStageLabel(stage) {
const text = String(stage || '')
if (!SSH_ERROR_STAGE_RE.test(text)) return ''
const family = text.startsWith('file/') ? 'file' : text.startsWith('forward/') ? 'forward' : ''
const key = family ? `error.stage.${family}` : `error.stage.${text.replace(/\//gu, '.')}`
const label = t(key)
return label === key ? '' : t('error.stage.label', { stage: label })
}
function errorActionLabel(action) {
const text = String(action || '')
const key = SSH_ERROR_ACTION_KEYS[text]
if (!key) return ''
return t(key)
}
function errorDetailOf(source) {
const record = source && typeof source === 'object' ? source : {}
const stage = errorStageLabel(record.stage)
const action = record.action === 'retry' && record.retryable === false
? ''
: errorActionLabel(record.action)
if (stage && action) return `${stage} · ${t('error.action.label', { action })}`
return stage || (action ? t('error.action.label', { action }) : '')
}
function panelFailure(error) {
const info = panelErrorOf(error)
const wrapped = new Error(info.message)
wrapped.code = info.code
wrapped.hint = info.hint
wrapped.retryable = info.retryable
wrapped.stage = info.stage
wrapped.action = info.action
wrapped.panelError = info
return wrapped
}
function panelDataOf(snapshot) {
const data = snapshot && snapshot.data
if (!data || typeof data !== 'object') return { hosts: [], workspaces: [], settings: null, generatedAt: '' }
return data
}
function panelHostOf(snapshot, hostId) {
if (!hostId) return null
return panelDataOf(snapshot).hosts.find((host) => host.id === hostId) || null
}
function panelWorkspacesOf(snapshot, hostId) {
return panelDataOf(snapshot).workspaces.filter((workspace) => workspace.hostId === hostId)
}
function panelProjectsOf(snapshot, hostId) {
return panelDataOf(snapshot).workspaces
.filter((workspace) => workspace.hostId === hostId)
.sort((left, right) => String(right.lastOpenedAt || right.updatedAt || '')
.localeCompare(String(left.lastOpenedAt || left.updatedAt || '')))
}
function panelSettingsOf(snapshot) {
return panelDataOf(snapshot).settings || null
}
function panelExpectedVersion(settings) {
if (typeof effectiveDshVersion === 'function') return effectiveDshVersion(settings)
return String(settings?.resolvedDshVersion || settings?.dshVersion || '')
}
function panelPresence(host, workspaces) {
if (!host) return { stage: 'unconnected', label: t('panel.presence.unconnected'), tone: 'idle', online: false, source: 'no-host' }
if (host.updating) return { stage: 'deploying', label: t('panel.presence.deploying'), tone: 'progress', online: false, source: 'host.updating' }
if (host.disconnectedAt) return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'idle', online: false, source: 'host.disconnectedAt' }
if (host.serviceState === 'stopped') return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'idle', online: false, source: 'host.serviceState' }
const related = (workspaces || []).filter((workspace) => workspace.hostId === host.id)
const connState = String(host.connState || '')
if (connState === 'reconnecting') return { stage: 'reconnecting', label: t('panel.presence.reconnecting'), tone: 'progress', online: false, source: 'host.connState' }
if (connState === 'deploying') return { stage: 'deploying', label: t('panel.presence.deploying'), tone: 'progress', online: false, source: 'host.connState' }
if (connState === 'connecting') return { stage: 'connecting', label: t('panel.presence.connecting'), tone: 'progress', online: false, source: 'host.connState' }
if (connState === 'connected' || connState === 'running') {
if (connState === 'running' || related.some((workspace) => workspace.status?.state === 'running')) {
return { stage: 'running', label: t('panel.presence.running'), tone: 'success', online: true, source: connState === 'running' ? 'host.connState' : 'workspace.status' }
}
return { stage: 'connected', label: t('panel.presence.connected'), tone: 'success', online: true, source: 'host.connState' }
}
if (connState === 'error' || connState === 'unreachable' || connState === 'disconnected') {
return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'error', online: false, failed: true, source: 'host.connState' }
}
if (related.some((workspace) => workspace.status?.state === 'running')) {
return { stage: 'running', label: t('panel.presence.running'), tone: 'success', online: true, source: 'workspace.status' }
}
if (related.some((workspace) => workspace.status?.state === 'starting')) {
return { stage: 'connecting', label: t('panel.presence.connecting'), tone: 'progress', online: false, source: 'workspace.status' }
}
if (host.connError || related.some((workspace) => workspace.status?.state === 'error')) {
return { stage: 'disconnected', label: t('panel.presence.disconnected'), tone: 'error', online: false, failed: true, source: host.connError ? 'host.connError' : 'workspace.status' }
}
return { stage: 'unconnected', label: t('panel.presence.unconnected'), tone: 'idle', online: false, source: 'none' }
}
function connectionStageOf(host, workspaces) {
return panelPresence(host, workspaces)
}
function visibilityPayload(input) {
const value = input || {}
const mounted = Boolean(value.mounted)
const documentVisible = value.documentVisible !== false
const windowVisible = value.windowVisible !== false
return {
mounted,
documentVisible,
windowVisible,
visible: mounted && documentVisible && windowVisible,
surface: 'ssh-remote'
}
}
function panelServiceState(host, workspaces) {
if (!host) return { state: 'unknown', tone: 'idle', label: t('panel.service.unknown') }
if (host.updating) return { state: 'installing', tone: 'progress', label: t('panel.service.installing') }
if (host.serviceState === 'stopped') return { state: 'stopped', tone: 'warn', label: t('panel.service.stopped') }
const related = (workspaces || []).filter((workspace) => workspace.hostId === host.id)
const failed = host.serviceState === 'error'
|| host.connState === 'error'
|| related.some((workspace) => workspace.status?.state === 'error')
if (failed) return { state: 'error', tone: 'error', label: t('panel.service.error') }
return { state: 'running', tone: 'success', label: t('panel.service.running') }
}
function panelVersionState(host, workspaces, expectedVersion) {
const related = (workspaces || []).filter((workspace) => workspace.hostId === host?.id)
const deployed = String(host?.runtimeVersion || related.find((workspace) => workspace.dshVersion)?.dshVersion || '')
.replace(/^v/iu, '')
const wanted = String(expectedVersion || '').replace(/^v/iu, '')
const needsUpdate = Boolean(deployed && wanted && deployed !== wanted)
const label = needsUpdate
? t('panel.version.update', { from: `v${deployed}`, to: `v${wanted}` })
: deployed ? `v${deployed}` : ''
return { deployed, wanted, needsUpdate, label, tone: needsUpdate ? 'warn' : 'idle' }
}
function panelAttentionForHost(host, workspaces, expectedVersion) {
if (!host) return null
const related = (workspaces || []).filter((workspace) => workspace.hostId === host.id)
const failedWorkspace = related.find((workspace) => workspace.status?.state === 'error')
if (host.connState === 'error' || host.connError) {
return {
tone: 'error',
reason: t('panel.attention.reason.connectFailed'),
detail: String(host.connError || ''),
action: 'retry',
section: 'health'
}
}
if (host.serviceState === 'error' || failedWorkspace) {
return {
tone: 'error',
reason: t('panel.attention.reason.serviceError'),
detail: String(failedWorkspace?.status?.errorText || ''),
action: 'logs',
section: 'service'
}
}
if (host.updating) {
return {
tone: 'progress',
reason: t('panel.attention.reason.installing'),
detail: host.updatingVersion ? `v${String(host.updatingVersion).replace(/^v/iu, '')}` : '',
action: 'view',
section: 'service'
}
}
if (host.connState === 'connecting' || related.some((workspace) => workspace.status?.state === 'starting')) {
return { tone: 'progress', reason: t('panel.attention.reason.connecting'), detail: '', action: 'view', section: 'health' }
}
if (host.serviceState === 'stopped') {
return { tone: 'warn', reason: t('panel.attention.reason.stopped'), detail: '', action: 'reconnect', section: 'service' }
}
const version = panelVersionState(host, workspaces, expectedVersion)
if (version.needsUpdate) {
return { tone: 'warn', reason: t('panel.attention.reason.outdated'), detail: version.label, action: 'update', section: 'service' }
}
return null
}
const PANEL_ATTENTION_WEIGHT = { error: 0, progress: 1, warn: 2 }
function panelAttentionItems(snapshot) {
const data = panelDataOf(snapshot)
const expectedVersion = panelExpectedVersion(data.settings)
const index = new Map()
for (const workspace of data.workspaces || []) {
const list = index.get(workspace.hostId)
if (list) list.push(workspace)
else index.set(workspace.hostId, [workspace])
}
const items = []
for (const host of data.hosts) {
const entry = panelAttentionForHost(host, index.get(host.id) || [], expectedVersion)
if (entry) items.push({ hostId: host.id, hostName: host.name || '', ...entry })
}
return items.sort((left, right) => {
const weight = (PANEL_ATTENTION_WEIGHT[left.tone] ?? 9) - (PANEL_ATTENTION_WEIGHT[right.tone] ?? 9)
if (weight !== 0) return weight
return String(left.hostName).localeCompare(String(right.hostName))
})
}
function panelSortHosts(snapshot, sort = 'attention') {
const data = panelDataOf(snapshot)
const expectedVersion = panelExpectedVersion(data.settings)
const index = new Map()
for (const workspace of data.workspaces || []) {
const list = index.get(workspace.hostId)
if (list) list.push(workspace)
else index.set(workspace.hostId, [workspace])
}
const rows = data.hosts.map((host) => {
const related = index.get(host.id) || []
return {
host,
presence: panelPresence(host, related),
service: panelServiceState(host, related),
version: panelVersionState(host, related, expectedVersion)
}
})
const byName = (left, right) => String(left.host.name || '').localeCompare(String(right.host.name || ''))
if (sort === 'recent') {
return rows.sort((left, right) => {
const rightAt = String(right.host.lastOnlineAt || '')
const leftAt = String(left.host.lastOnlineAt || '')
if (rightAt !== leftAt) return rightAt.localeCompare(leftAt)
return byName(left, right)
})
}
if (sort === 'projects') {
return rows.sort((left, right) => {
const count = (Number(right.host.projectCount) || 0) - (Number(left.host.projectCount) || 0)
return count !== 0 ? count : byName(left, right)
})
}
if (sort === 'name') return rows.sort(byName)
return rows.sort((left, right) => {
const leftWeight = left.presence.failed ? 0 : left.presence.tone === 'progress' ? 1 : left.version.needsUpdate || left.service.tone === 'warn' ? 2 : 3
const rightWeight = right.presence.failed ? 0 : right.presence.tone === 'progress' ? 1 : right.version.needsUpdate || right.service.tone === 'warn' ? 2 : 3
if (leftWeight !== rightWeight) return leftWeight - rightWeight
return byName(left, right)
})
}
function panelMatchesQuery(host, workspaces, query) {
const needle = String(query || '').trim().toLocaleLowerCase()
if (!needle) return true
if (String(host.name || '').toLocaleLowerCase().includes(needle)) return true
if (String(typeof targetLabelFor === 'function' ? targetLabelFor(host) : '').toLocaleLowerCase().includes(needle)) return true
return (workspaces || []).some((workspace) => workspace.hostId === host.id
&& `${workspace.name || ''} ${workspace.remotePath || ''}`.toLocaleLowerCase().includes(needle))
}
const panelStore = (() => {
const listeners = new Set()
let snapshot = { status: 'idle', data: null, error: null, fetchedAt: 0 }
const ui = {
selectedDeviceId: '',
search: '',
sort: 'attention',
expandedAttention: false,
view: 'list',
section: ''
}
let inflight = null
let lastStartedAt = 0
let lastNavigationAt = 0
let pollTimer = null
let pollRetain = 0
let visibilityBound = false
let uiState = { ...ui }
const clientId = (() => {
try {
if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
} catch {
}
return `win-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
})()
const emit = () => {
for (const listener of [...listeners]) {
try {
listener()
} catch {
}
}
}
const setSnapshot = (next) => {
snapshot = typeof next === 'function' ? next(snapshot) : next
emit()
}
const setUi = (patch) => {
let changed = false
for (const [key, value] of Object.entries(patch)) {
if (ui[key] !== value) {
ui[key] = value
changed = true
}
}
if (changed) {
uiState = { ...ui }
emit()
}
}
const pollInterval = () => {
const raw = Number(snapshot.data?.settings?.pollIntervalMs)
const value = Number.isFinite(raw) && raw >= 1000 ? raw : PANEL_POLL_FALLBACK_MS
return Math.min(Math.max(Math.round(value), 1000), 120000)
}
const clearPoll = () => {
if (pollTimer !== null) {
clearTimeout(pollTimer)
pollTimer = null
}
}
const schedulePoll = () => {
clearPoll()
if (pollRetain <= 0) return
pollTimer = setTimeout(() => {
pollTimer = null
if (pollRetain <= 0) return
if (typeof document !== 'undefined' && document.hidden) return
void refresh({ force: true }).then(() => schedulePoll())
}, pollInterval())
}
const onVisibility = () => {
reportVisibility()
if (pollRetain <= 0) return
if (typeof document !== 'undefined' && document.hidden) {
clearPoll()
clearHeartbeat()
return
}
armHeartbeat()
void refresh({ force: true }).then(() => schedulePoll())
}
const bindVisibility = () => {
if (visibilityBound || typeof document === 'undefined') return
visibilityBound = true
document.addEventListener('visibilitychange', onVisibility)
}
const unbindVisibility = () => {
if (!visibilityBound || typeof document === 'undefined') return
visibilityBound = false
document.removeEventListener('visibilitychange', onVisibility)
}
let lastVisibilityReport = ''
const reportVisibility = (options = {}) => {
const documentVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden'
const windowVisible = typeof window === 'undefined' || !window.document?.hidden
const payload = visibilityPayload({ mounted: pollRetain > 0, documentVisible, windowVisible })
payload.clientId = clientId
const key = `${payload.mounted}:${payload.visible}`
if (!options.force && key === lastVisibilityReport) return
lastVisibilityReport = key
try {
void api('POST', '/ssh-remote/runtime/visibility', payload).catch(() => {})
} catch {
}
}
let heartbeatTimer = null
const clearHeartbeat = () => {
if (heartbeatTimer !== null) {
clearTimeout(heartbeatTimer)
heartbeatTimer = null
}
}
const armHeartbeat = () => {
clearHeartbeat()
if (pollRetain <= 0) return
if (typeof document !== 'undefined' && document.hidden) return
heartbeatTimer = setTimeout(() => {
heartbeatTimer = null
if (pollRetain <= 0) return
if (typeof document !== 'undefined' && document.hidden) return
reportVisibility({ force: true })
armHeartbeat()
}, PANEL_VISIBILITY_HEARTBEAT_MS)
}
const releasePoll = () => {
pollRetain = Math.max(0, pollRetain - 1)
if (pollRetain === 0) {
clearPoll()
clearHeartbeat()
unbindVisibility()
reportVisibility()
}
}
function refresh(options = {}) {
const force = Boolean(options && options.force)
if (inflight) return inflight
if (!force && Date.now() - lastStartedAt < PANEL_REFRESH_THROTTLE_MS) {
return Promise.resolve(snapshot)
}
lastStartedAt = Date.now()
if (!snapshot.data) {
setSnapshot({ status: 'loading', data: null, error: null, fetchedAt: snapshot.fetchedAt })
}
inflight = api('GET', '/ssh-remote/overview')
.then((data) => {
const next = {
status: 'ready',
data: {
hosts: Array.isArray(data?.hosts) ? data.hosts : [],
workspaces: Array.isArray(data?.workspaces) ? data.workspaces : [],
settings: data?.settings || null,
generatedAt: String(data?.generatedAt || '')
},
error: null,
fetchedAt: Date.now()
}
setSnapshot(next)
if (typeof applyRowMeta === 'function') {
try {
applyRowMeta(data)
} catch {
}
}
if (typeof syncForwardsAutostart === 'function') {
for (const host of next.data.hosts) {
try {
syncForwardsAutostart(host)
} catch {
}
}
}
return next
})
.catch((error) => {
const next = {
status: snapshot.data ? 'ready' : 'error',
data: snapshot.data,
error: panelErrorOf(error),
fetchedAt: snapshot.fetchedAt
}
setSnapshot(next)
return next
})
.finally(() => {
inflight = null
})
return inflight
}
const touchNavigation = () => {
lastNavigationAt = Date.now()
}
return {
getSnapshot() {
return snapshot
},
getState() {
return uiState
},
subscribe(listener) {
if (typeof listener !== 'function') return () => {}
listeners.add(listener)
return () => listeners.delete(listener)
},
refresh,
startPolling() {
pollRetain += 1
bindVisibility()
reportVisibility()
armHeartbeat()
if (pollRetain === 1) {
schedulePoll()
}
if (Date.now() - snapshot.fetchedAt > PANEL_REFRESH_THROTTLE_MS) void refresh({ force: true })
return releasePoll
},
stopPolling() {
releasePoll()
},
setSearch(value) {
setUi({ search: String(value ?? '') })
},
setSort(value) {
setUi({ sort: PANEL_SORT_KEYS.includes(value) ? value : 'attention' })
},
setExpandedAttention(value) {
setUi({ expandedAttention: Boolean(value) })
},
navigate(options = {}) {
const deviceId = options.deviceId === undefined || options.deviceId === null ? '' : String(options.deviceId)
const section = options.section === undefined || options.section === null ? '' : String(options.section)
touchNavigation()
setUi(deviceId
? { selectedDeviceId: deviceId, view: 'detail', section }
: { selectedDeviceId: '', view: 'list', section: '' })
},
showList() {
touchNavigation()
setUi({ view: 'list', section: '', selectedDeviceId: '' })
},
setSection(section) {
setUi({ section: String(section || '') })
},
hasRecentNavigation(maxAgeMs = 1500) {
return Boolean(lastNavigationAt && Date.now() - lastNavigationAt < maxAgeMs)
},
async saveHost(host) {
try {
const result = await api('POST', '/ssh-remote/hosts/save', { host })
if (host?.id && host.name) {
setSnapshot((current) => {
const data = panelDataOf(current)
if (!data.hosts.some((row) => row.id === host.id)) return current
return {
...current,
data: {
...data,
hosts: data.hosts.map((row) => (row.id === host.id ? { ...row, name: host.name } : row))
}
}
})
}
void refresh({ force: true })
return result
} catch (error) {
throw panelFailure(error)
}
},
async deleteHost(hostId) {
try {
const result = await api('POST', '/ssh-remote/hosts/delete', { id: hostId })
void refresh({ force: true })
return result
} catch (error) {
throw panelFailure(error)
}
},
async hostAction(hostId, op, extra = {}) {
try {
const result = await api('POST', '/ssh-remote/hosts/action', { id: hostId, op, ...extra })
void refresh({ force: true })
if (typeof loadRowMeta === 'function') {
Promise.resolve(loadRowMeta(true))
.then(() => {
if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate()
})
.catch(() => {})
}
return result
} catch (error) {
throw panelFailure(error)
}
},
async workspaceAction(op, workspaceId, extra = {}) {
try {
const result = await api('POST', '/ssh-remote/workspaces/action', { op, id: workspaceId, ...extra })
if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate(true)
void refresh({ force: true })
return result
} catch (error) {
throw panelFailure(error)
}
},
async renameWorkspace(workspaceId, name) {
try {
const result = await api('POST', '/ssh-remote/workspaces/rename', { id: workspaceId, name })
void refresh({ force: true })
return result
} catch (error) {
throw panelFailure(error)
}
},
async pinWorkspace(workspaceId, pinned) {
try {
const result = await api('POST', '/ssh-remote/workspaces/pin', { id: workspaceId, pinned })
setSnapshot((current) => {
const data = panelDataOf(current)
if (!data.workspaces.some((row) => row.id === workspaceId)) return current
return {
...current,
data: {
...data,
workspaces: data.workspaces.map((row) => (row.id === workspaceId ? { ...row, pinned } : row))
}
}
})
void refresh({ force: true })
return result
} catch (error) {
throw panelFailure(error)
}
},
async updateSettings(patch) {
const previous = panelDataOf(snapshot).settings
const optimistic = { ...(previous || {}), ...(patch || {}) }
setSnapshot((current) => ({
...current,
data: { ...panelDataOf(current), settings: optimistic }
}))
try {
const result = await api('POST', '/ssh-remote/settings', { settings: patch || {} })
if (result?.settings) {
setSnapshot((current) => ({
...current,
data: { ...panelDataOf(current), settings: result.settings }
}))
if (typeof loadRowMeta === 'function') {
Promise.resolve(loadRowMeta(true))
.then(() => {
if (typeof decorateRemoteRows === 'function') decorateRemoteRows()
})
.catch(() => {})
}
}
return result
} catch (error) {
setSnapshot((current) => ({
...current,
data: { ...panelDataOf(current), settings: previous }
}))
throw panelFailure(error)
}
},
async openWorkspace(workspace) {
if (!workspace?.id) throw panelFailure(new Error(t('common.unknownError')))
try {
return await api('POST', '/ssh-remote/workspaces/open', { id: workspace.id })
} catch (error) {
throw panelFailure(error)
}
},
openTerminal(options = {}) {
if (typeof openRemoteTerminal === 'function') {
const opened = openRemoteTerminal(options)
if (opened === false) {
throw panelFailure(Object.assign(new Error(t('panel.terminalUnavailable')), { retryable: false }))
}
return opened
}
throw panelFailure(Object.assign(new Error(t('panel.terminalUnavailable')), { retryable: false }))
},
openFiles(workspace) {
if (typeof openWorkspaceFiles === 'function') {
const opened = openWorkspaceFiles(workspace)
if (opened === false) {
throw panelFailure(Object.assign(new Error(t('panel.filesUnavailable')), { retryable: false }))
}
return opened
}
throw panelFailure(Object.assign(new Error(t('panel.filesUnavailable')), { retryable: false }))
},
warmHost(hostId) {
return panelWarmHost(hostId)
}
}
})()
const panelWarmAt = new Map()
async function panelWarmHost(hostId) {
if (!hostId) return
const current = panelHostOf(panelStore.getSnapshot(), hostId)
if (current && (current.connState === 'connected' || current.connState === 'running')) return
const last = panelWarmAt.get(hostId) || 0
if (Date.now() - last < 60000) return
panelWarmAt.set(hostId, Date.now())
try {
await api('POST', '/ssh-remote/hosts/warm', { id: hostId })
} catch {
}
}
function usePanelSnapshot() {
const [snapshot, setSnapshot] = useState(() => panelStore.getSnapshot())
useEffect(() => panelStore.subscribe(() => setSnapshot(panelStore.getSnapshot())), [])
return snapshot
}
function usePanelUiState() {
const [ui, setUi] = useState(() => panelStore.getState())
useEffect(() => panelStore.subscribe(() => {
const next = panelStore.getState()
setUi((current) => (current === next ? current : next))
}), [])
return ui
}
function usePanelSurface() {
const snapshot = usePanelSnapshot()
useEffect(() => panelStore.startPolling(), [])
return snapshot
}
Object.assign(DICT.zh, {
'z.phase.workspace': '打开工作区目录',
'z.hostKeySeen': '主机密钥指纹 {fingerprint}',
'z.install.updateNote': '远端当前为 dsh {from}，将替换为本机的 dsh {to}。工作区、任务、设置和登录信息都会保留。',
'z.project.create': '创建工作区',
'z.project.name': '工作区名称',
'z.project.new': '新工作区',
'z.project.existingHint': '这台设备上已有工作区？',
'z.project.switchDeviceDescription': '将清除已选文件夹，工作区名称保留。',
'z.project.noExisting': '此设备上没有已有工作区',
'z.project.createFailed': '创建工作区失败',
'settings.editConnectionDescription': '连接信息将在下次连接时生效，不会改变已有工作区和任务。',
'device.removeDeviceDescription': '将删除本机上的全部连接、凭据和工作区记录，不影响远端服务与数据。',
'device.reinstallRemoteServiceHint': '用本机版本重新安装，保留工作区和任务',
'device.reinstallRemoteServiceDescription': '将在 {source} 上重新安装 DSH {version}。损坏的程序文件会被替换，工作区、任务、设置和登录信息都会保留。',
'diag.noWorkspace': '这台设备还没有工作区',
'onboarding.lead': '远程工作区就是让 dsh 跑在另一台机器上，工作区、会话、终端都在本机 dsh 里用。',
'onboarding.step3': '在侧栏点开工作区就能用',
'onboarding.step3Hint': '聊天、终端、文件都在 dsh 里；远程工作区和本地工作区一样出现在侧栏。'
})
Object.assign(DICT.en, {
'z.phase.workspace': 'Open workspace folder',
'z.hostKeySeen': 'Host key fingerprint {fingerprint}',
'z.install.updateNote': 'The remote runs dsh {from}; it will be replaced with dsh {to} from this computer. Workspaces, tasks, settings and sign-in data are kept.',
'z.project.create': 'Create workspace',
'z.project.name': 'Workspace name',
'z.project.new': 'New workspace',
'z.project.existingHint': 'Workspace already on this device?',
'z.project.switchDeviceDescription': 'Selected folders will be cleared; the workspace name is kept.',
'z.project.noExisting': 'No existing workspace on this device',
'z.project.createFailed': 'Could not create the workspace',
'settings.editConnectionDescription': 'Connection changes apply the next time you connect; existing workspaces and tasks are not affected.',
'device.removeDeviceDescription': 'This removes all local connections, credentials, and workspace records. Remote services and data are not affected.',
'device.reinstallRemoteServiceHint': 'Uses this computer\'s version. Workspaces and tasks are kept.',
'device.reinstallRemoteServiceDescription': 'DSH {version} will be reinstalled on {source}. Damaged program files are replaced. Workspaces, tasks, settings, and sign-in information are kept.',
'diag.noWorkspace': 'No workspace on this device yet',
'onboarding.lead': 'A remote workspace runs dsh on another machine — workspaces, sessions and terminals all stay inside your local dsh.',
'onboarding.step3': 'Open the workspace from the sidebar',
'onboarding.step3Hint': 'Chat, terminal and files all live in dsh; the remote workspace appears in the sidebar like a local one.'
})
Object.assign(DICT.zh, {
'z.authAgent': '使用 ssh-agent',
'z.authAgentHint': '使用本机 ssh-agent 里已加载的私钥认证，插件不保存任何私钥或口令。请先启动 ssh-agent 并 ssh-add 加载私钥。',
'z.authKey': '私钥',
'z.authPassword': '密码'
})
Object.assign(DICT.en, {
'z.authAgent': 'Use ssh-agent',
'z.authAgentHint': 'Authenticate with a key already loaded in the local ssh-agent; the plugin stores no key or passphrase. Start ssh-agent and add your key with ssh-add first.',
'z.authKey': 'Key',
'z.authPassword': 'Password'
})
function emptyHostForm() {
return {
id: '',
kind: 'ssh',
name: '',
host: '',
port: 22,
username: 'root',
authKind: 'password',
password: '',
privateKeyPath: '',
passphrase: '',
distro: '',
wslUser: '',
container: '',
manualContainer: '',
dockerMode: 'manual',
image: '',
defaultPath: '~',
hostKeyMode: 'accept-new',
assetInstallMode: 'local-download-upload'
}
}
function hostToForm(host) {
return {
id: host.id,
kind: host.kind === 'wsl' || host.kind === 'docker' ? host.kind : 'ssh',
name: host.name || '',
host: host.host || '',
port: host.port || 22,
username: host.username || 'root',
authKind: host.auth?.kind === 'agent' ? 'agent' : host.auth?.kind === 'key' ? 'key' : 'password',
password: '',
privateKeyPath: host.auth?.privateKeyPath || '',
passphrase: '',
distro: host.distro || '',
wslUser: host.user || '',
container: host.container || '',
manualContainer: host.container || '',
dockerMode: host.container ? 'select' : 'manual',
image: host.image || '',
defaultPath: host.defaultPath || '~',
hostKeyMode: host.hostKeyMode || 'accept-new',
assetInstallMode: host.assetInstallMode || 'local-download-upload'
}
}
function formatLogClock(iso) {
const date = new Date(iso)
if (!iso || Number.isNaN(date.getTime())) return ''
return date.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
function DeviceSwitch({ checked, disabled, label, onChange }) {
return h('button', {
type: 'button',
role: 'switch',
className: 'rem-switch',
'aria-checked': checked ? 'true' : 'false',
'aria-label': label,
disabled: Boolean(disabled),
onClick: () => onChange?.(!checked)
}, h('span', { 'aria-hidden': 'true' }))
}
Object.assign(DICT.zh, {
'panel.sortAria': '排序方式：{value}',
'panel.language': '语言',
'panel.languageDescription': '插件界面语言默认跟随 DSH 界面语言；也可以在这里固定。切换后页面会重新加载。',
'panel.languageFollow': '跟随 DSH'
})
Object.assign(DICT.en, {
'panel.sortAria': 'Sort by: {value}',
'panel.language': 'Language',
'panel.languageDescription': 'Follow the DSH interface language, or pin the plugin language here. Switching reloads the page.',
'panel.languageFollow': 'Follow DSH'
})
const PANEL_ATTENTION_ACTION_LABEL = {
retry: 'panel.attention.action.retry',
reconnect: 'panel.attention.action.reconnect',
update: 'panel.attention.action.update',
logs: 'panel.attention.action.logs',
view: 'panel.attention.action.view'
}
const PANEL_WARM_DWELL_MS = 400
const PANEL_LIST_MODEL_CACHE = { data: null, hostKey: '', sort: '', search: '', model: null }
function panelListModelFor(snapshot, hosts, sort = 'attention', search = '') {
const data = panelDataOf(snapshot)
const hostList = Array.isArray(hosts) ? hosts : (Array.isArray(data.hosts) ? data.hosts : [])
const hostKey = hostList.map((host) => String(host?.id ?? '')).join('\u0001')
const cache = PANEL_LIST_MODEL_CACHE
if (cache.data === data && cache.hostKey === hostKey && cache.sort === sort && cache.search === search) {
return cache.model
}
const workspaces = Array.isArray(data.workspaces) ? data.workspaces : []
const visibleIds = new Set(hostList.map((host) => host?.id))
const projectsByHost = new Map()
for (const workspace of workspaces) {
const list = projectsByHost.get(workspace?.hostId)
if (list) list.push(workspace)
else projectsByHost.set(workspace?.hostId, [workspace])
}
for (const list of projectsByHost.values()) {
list.sort((left, right) => String(right.lastOpenedAt || right.updatedAt || '')
.localeCompare(String(left.lastOpenedAt || left.updatedAt || '')))
}
const attention = panelAttentionItems(snapshot).filter((item) => visibleIds.has(item.hostId))
const rows = panelSortHosts(snapshot, sort)
.filter((row) => visibleIds.has(row.host.id))
.filter((row) => panelMatchesQuery(row.host, projectsByHost.get(row.host.id) || [], search))
const model = {
data,
hosts: hostList,
workspaces,
visibleIds,
attention,
rows,
projectsByHost,
projectCount: workspaces.length
}
cache.data = data
cache.hostKey = hostKey
cache.sort = sort
cache.search = search
cache.model = model
return model
}
function panelAttentionActionLabel(item) {
return t(PANEL_ATTENTION_ACTION_LABEL[item?.action] || PANEL_ATTENTION_ACTION_LABEL.view)
}
function panelRowMenuItems(snapshot, host) {
return [
{
id: 'terminal',
label: t('panel.detail.openTerminal'),
icon: h(Icon, { name: 'terminal', size: 14 })
},
{ id: 'edit', label: t('device.edit'), icon: h(Icon, { name: 'edit', size: 14 }) },
{ id: 'delete', label: t('device.removeDevice'), icon: h(Icon, { name: 'trash', size: 14 }), danger: true }
]
}
function NeedAttentionSection({ items = [], expanded = false, onOpen, onAction, onToggle } = {}) {
if (!items.length) return null
const shown = expanded ? items : items.slice(0, PANEL_ATTENTION_LIMIT)
const rest = items.length - shown.length
return h('section', { className: 'sshR-panel-attention', 'aria-label': t('panel.attentionTitle') },
h('div', { className: 'sshR-panel-attention-head' },
h('h3', { className: 'sshR-panel-attention-title' }, t('panel.attentionTitle')),
h('span', { className: 'sshR-panel-attention-count' }, String(items.length))
),
h('ul', { className: 'sshR-panel-attention-list', role: 'list' },
shown.map((item) => h('li', { key: item.hostId, role: 'listitem', className: 'sshR-panel-attention-item' },
h(StateDot, { tone: item.tone, size: 8, className: 'sshR-panel-attention-dot' }),
h('button', {
type: 'button',
className: 'sshR-panel-attention-main',
title: item.detail ? `${item.reason} · ${item.detail}` : item.reason,
onClick: () => onOpen?.(item)
},
h('span', { className: 'sshR-panel-attention-name' }, item.hostName),
h('span', { className: 'sshR-panel-attention-reason' },
item.detail ? `${item.reason} · ${item.detail}` : item.reason)
),
h('span', { className: 'sshR-panel-attention-action' },
h('button', {
type: 'button',
className: 'sshR-panel-linkbtn',
onClick: () => onAction?.(item)
}, panelAttentionActionLabel(item))
)
))
),
items.length > PANEL_ATTENTION_LIMIT
? h('button', {
type: 'button',
className: 'sshR-panel-attention-more sshR-panel-linkbtn',
onClick: () => onToggle?.(!expanded)
}, rest > 0
? t('panel.attentionMore', { count: rest })
: t('panel.attentionLess'))
: null
)
}
function PanelPreferences({ settings, onChange } = {}) {
const [language, setLanguage] = useState(() => langMode())
const chooseLanguage = (next) => {
setLanguage(next)
setLangMode(next)
}
const rows = [
{
key: 'hideProjectDeviceNames',
title: t('device.hideProjectDeviceNames'),
description: t('device.hideProjectDeviceNamesDescription')
},
{
key: 'startupAutoReconnect',
title: t('device.startupAutoReconnect'),
description: t('device.startupAutoReconnectDescription')
}
]
return h('div', null,
h('section', { className: 'sshR-panel-prefs', 'aria-label': t('panel.language') },
h('h3', { className: 'sshR-panel-prefs-title' }, t('panel.language')),
h('div', { className: 'sshR-panel-pref' },
h('div', { className: 'sshR-panel-pref-copy' },
h('p', { className: 'sshR-panel-pref-desc' }, t('panel.languageDescription'))
),
h(SegmentedControl, {
group: true,
options: [
{ value: 'follow', label: t('panel.languageFollow') },
{ value: 'zh', label: '中文' },
{ value: 'en', label: 'English' }
],
value: language,
label: t('panel.language'),
onChange: chooseLanguage
})
)
),
h('section', { className: 'sshR-panel-prefs', 'aria-label': t('panel.prefsTitle') },
h('h3', { className: 'sshR-panel-prefs-title' }, t('panel.prefsTitle')),
rows.map((row) => h('div', { key: row.key, className: 'sshR-panel-pref' },
h('div', { className: 'sshR-panel-pref-copy' },
h('p', { className: 'sshR-panel-pref-desc' }, row.description)
),
h(Switch, {
checked: Boolean(settings?.[row.key]),
label: row.title,
onChange: (value) => onChange?.(row.key, value)
})
))
)
)
}
function PanelList({
surface = 'settings',
snapshot,
onCreate,
onEdit,
onDelete,
onImport,
onOpenDevice,
onAttentionAction,
onOpenTerminal,
onDismissOnboarding,
onPreferenceChange,
onFlash,
openSettings
} = {}) {
const ui = usePanelUiState()
const [menu, setMenu] = useState(null)
const [refreshing, setRefreshing] = useState(false)
const [knownCount, setKnownCount] = useState(null)
const focusIndexRef = useRef(-1)
const rowRefs = useRef(new Map())
const rowRefCallbacks = useRef(new Map())
const rowRefFor = (hostId) => {
const existing = rowRefCallbacks.current.get(hostId)
if (existing) return existing
const callback = (node) => {
if (node) rowRefs.current.set(hostId, node)
else rowRefs.current.delete(hostId)
}
rowRefCallbacks.current.set(hostId, callback)
return callback
}
const warmTimers = useRef(new Map())
const pageRef = useRef(null)
const menuAnchorRef = useRef(null)
const data = panelDataOf(snapshot)
const settings = data.settings || null
const allHosts = typeof visibleHosts === 'function' ? visibleHosts(data.hosts) : data.hosts
const model = panelListModelFor(snapshot, allHosts, ui.sort, ui.search)
const attention = model.attention
const sorted = model.rows
const projectCount = model.projectCount
const summary = allHosts.length
? t('panel.summary', { devices: allHosts.length, projects: projectCount })
: t('panel.summaryEmpty')
const summaryText = attention.length
? `${summary} · ${t('panel.summaryAttention', { count: attention.length })}`
: summary
const loadKnownCount = useCallback(async () => {
try {
const result = await api('GET', '/ssh-remote/known-hosts')
setKnownCount(Array.isArray(result?.entries) ? result.entries.length : null)
} catch {
setKnownCount(null)
}
}, [])
useEffect(() => { void loadKnownCount() }, [loadKnownCount])
useEffect(() => () => {
focusIndexRef.current = -1
rowRefs.current.clear()
rowRefCallbacks.current.clear()
for (const timer of warmTimers.current.values()) clearTimeout(timer)
warmTimers.current.clear()
}, [])
useEffect(() => {
const pending = typeof panelTakeDetailFocusReturn === 'function' ? panelTakeDetailFocusReturn() : null
if (!pending || !pending.hostId) return
const row = rowRefs.current.get(pending.hostId)
if (row && typeof row.focus === 'function') {
const index = sorted.findIndex((entry) => entry.host && entry.host.id === pending.hostId)
if (index >= 0) focusIndexRef.current = index
row.focus()
return
}
focusSearch()
}, [])
const warmDwellStart = (host) => {
if (!host || host.connState === 'connected' || host.connState === 'running') return
if (warmTimers.current.has(host.id)) return
const hostId = host.id
const timer = setTimeout(() => {
warmTimers.current.delete(hostId)
void panelStore.warmHost(hostId)
}, PANEL_WARM_DWELL_MS)
warmTimers.current.set(hostId, timer)
}
const warmDwellCancel = (hostId) => {
const timer = warmTimers.current.get(hostId)
if (timer === undefined) return
clearTimeout(timer)
warmTimers.current.delete(hostId)
}
const focusRow = (index) => {
const row = sorted[index]
if (!row) return
focusIndexRef.current = index
rowRefs.current.get(row.host.id)?.focus?.()
}
const moveFocus = (delta) => {
if (!sorted.length) return
const next = focusIndexRef.current < 0
? 0
: Math.min(sorted.length - 1, Math.max(0, focusIndexRef.current + delta))
focusRow(next)
}
const focusSearch = () => {
pageRef.current?.querySelector('.sshR-panel-search .sshR-fieldInput,.sshR-panel-search input')?.focus?.()
}
const onRowKeyDown = (event, row, index) => {
if (event.key === 'ArrowDown') {
event.preventDefault()
focusIndexRef.current = index
moveFocus(1)
return
}
if (event.key === 'ArrowUp') {
event.preventDefault()
focusIndexRef.current = index
moveFocus(-1)
return
}
if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
event.preventDefault()
onOpenDevice?.(row.host.id)
return
}
if (event.key === 'Escape') {
event.preventDefault()
focusSearch()
}
}
const openMenu = (event, host) => {
const anchor = event?.currentTarget || event?.target
if (!anchor) return
menuAnchorRef.current = anchor
setMenu({ hostId: host.id })
}
const menuHost = menu ? data.hosts.find((host) => host.id === menu.hostId) || null : null
const onMenuSelect = (action) => {
const host = menuHost
setMenu(null)
if (!host) return
if (action === 'delete') onDelete?.(host)
else if (action === 'edit') onEdit?.(host)
else if (action === 'terminal') onOpenTerminal?.(host)
}
const refreshNow = async () => {
setRefreshing(true)
try {
await panelStore.refresh({ force: true })
} finally {
setRefreshing(false)
}
}
const openKnownHosts = async () => {
if (typeof openKnownHostsDialog !== 'function') return
try {
await openKnownHostsDialog()
} catch (error) {
onFlash?.(errorMessage(error))
}
void loadKnownCount()
}
const titleRow = h('div', { className: 'sshR-panel-head-row' },
surface === 'settings'
? h('h3', { className: 'sshR-sr-only' }, t('panel.heading'))
: h('h3', { className: 'sshR-panel-title' }, t('panel.heading')),
h('span', { className: 'sshR-panel-head-count' }, summaryText),
h('span', { className: 'sshR-panel-spacer' }),
h('div', { className: 'sshR-panel-head-actions' },
surface === 'sidebar' ? h(IconBtn, {
name: 'search',
title: t('quick.title'),
onClick: () => openQuickConnect()
}) : null,
h(IconBtn, {
name: 'rotate',
title: t('panel.refreshTitle'),
disabled: refreshing,
onClick: refreshNow
}),
h(Btn, {
kind: 'primary',
size: 'sm',
icon: h(Icon, { name: 'plus', size: 14 }),
onClick: onCreate
}, t('panel.new'))
)
)
const sortOptions = [
{ value: 'attention', label: t('panel.sort.attention') },
{ value: 'name', label: t('panel.sort.name') },
{ value: 'recent', label: t('panel.sort.recent') },
{ value: 'projects', label: t('panel.sort.projects') }
]
const sortCurrent = (sortOptions.find((option) => option.value === ui.sort) || sortOptions[0]).label
const sortLabel = t('panel.sortAria', { value: sortCurrent })
const toolbar = h('div', { className: 'sshR-panel-toolbar' },
h('div', { className: 'sshR-panel-search' },
h('span', { className: 'sshR-panel-search-icon' }, h(Icon, { name: 'search', size: 14 })),
h(Input, {
value: ui.search,
placeholder: t('panel.searchPlaceholder'),
'aria-label': t('panel.searchLabel'),
className: 'sshR-panel-search-input',
onKeyDown: (event) => {
if (event.key === 'ArrowDown') {
event.preventDefault()
focusRow(0)
}
if (event.key === 'Escape') {
event.preventDefault()
if (ui.search) panelStore.setSearch('')
const field = event.currentTarget || event.target
if (field && typeof field.blur === 'function') field.blur()
}
},
onChange: (value) => panelStore.setSearch(value)
}),
ui.search
? h(IconBtn, { name: 'x', size: 12, title: t('panel.searchClear'), onClick: () => panelStore.setSearch('') })
: null
),
h(Select, {
className: 'sshR-panel-sort',
label: sortLabel,
title: sortLabel,
value: ui.sort,
options: sortOptions,
onChange: (value) => panelStore.setSort(value)
}),
h('span', { className: 'sshR-sr-only' }, t('panel.sortLabel'))
)
const staleError = snapshot.data && snapshot.error
? h(ErrorRow, {
message: snapshot.error.message,
detail: [errorDetailOf(snapshot.error), snapshot.error.hint].filter(Boolean).join(' · '),
code: snapshot.error.code,
onRetry: snapshot.error.retryable === false ? null : refreshNow
})
: null
let content
if (!snapshot.data) {
content = snapshot.status === 'error'
? h(ErrorRow, {
message: snapshot.error?.message || t('panel.loadFailed'),
detail: [errorDetailOf(snapshot.error), snapshot.error?.hint].filter(Boolean).join(' · '),
code: snapshot.error?.code,
onRetry: snapshot.error?.retryable === false ? null : refreshNow
})
: h('div', { className: 'sshR-panel-loading', role: 'status', 'aria-busy': 'true' },
h(Spinner, { size: 16 }),
h('span', { className: 'sshR-panel-loading-text' }, t('panel.loading'))
)
} else if (!allHosts.length) {
content = h('div', { className: 'sshR-panel-empty-wrap' },
h(EmptyState, {
icon: h(Icon, { name: 'server', size: 24 }),
title: t('panel.emptyTitle'),
hint: t('panel.emptyHint'),
action: [
h(Btn, { key: 'create', kind: 'primary', size: 'sm', onClick: onCreate }, t('panel.emptyCreate')),
h(Btn, { key: 'import', kind: 'outline', size: 'sm', onClick: onImport }, t('panel.emptyImport'))
]
})
)
if (typeof OnboardingCard === 'function' && settings?.onboarded !== true) {
content = h('div', { className: 'sshR-panel-empty-wrap' },
content,
h(OnboardingCard, { onCreate, onDismiss: onDismissOnboarding })
)
}
} else if (!sorted.length) {
content = h(EmptyState, {
icon: h(Icon, { name: 'search', size: 20 }),
title: t('panel.noMatch', { query: ui.search }),
action: h(Btn, { kind: 'outline', size: 'sm', onClick: () => panelStore.setSearch('') }, t('panel.searchClear'))
})
} else {
content = h('ul', {
className: 'sshR-panel-list',
role: 'list',
'aria-label': t('panel.list.label'),
'aria-busy': snapshot.status === 'loading' ? 'true' : undefined
},
sorted.map((row, index) => {
const host = row.host
const projects = model.projectsByHost.get(host.id) || []
const address = typeof targetLabelFor === 'function' ? targetLabelFor(host) : ''
const lastOnline = host.lastOnlineAt ? fmtRelative(host.lastOnlineAt) : ''
const routes = Array.isArray(host.routes) ? host.routes.length : 0
const rowLabel = [host.name, address, row.presence.label].filter(Boolean).join(' · ')
return h('li', { key: host.id, role: 'listitem', className: 'sshR-panel-li' },
h('div', {
ref: rowRefFor(host.id),
className: `sshR-panel-row${ui.selectedDeviceId === host.id ? ' is-selected' : ''}`,
role: 'button',
tabIndex: 0,
'data-selected': ui.selectedDeviceId === host.id ? 'true' : undefined,
'aria-label': rowLabel,
onFocus: () => { focusIndexRef.current = index },
onPointerEnter: () => warmDwellStart(host),
onPointerLeave: () => warmDwellCancel(host.id),
onKeyDown: (event) => onRowKeyDown(event, row, index),
onClick: () => onOpenDevice?.(host.id)
},
h('div', { className: 'sshR-panel-row-top' },
h('span', { className: 'sshR-panel-name sshR-truncate' }, host.name),
host.isDefault ? h(Tag, { tone: 'neutral', className: 'sshR-panel-default-tag' }, t('panel.defaultTag')) : null,
h('span', { className: 'sshR-panel-state', 'data-tone': row.presence.tone },
h(StateDot, { tone: row.presence.tone, size: 8 }),
h('span', { className: 'sshR-panel-state-label', 'aria-live': 'polite' }, row.presence.label),
!row.presence.online
? h('span', { className: 'sshR-panel-state-time' }, lastOnline || t('panel.neverOnline'))
: null
)
),
h('div', { className: 'sshR-panel-row-addr' },
h('span', { className: 'sshR-mono sshR-truncate' }, typeof targetLabelFor === 'function' ? targetLabelFor(host) : ''),
routes > 1 ? h('span', { className: 'sshR-panel-routes' }, `· ${t('panel.routesCount', { count: routes })}`) : null
),
h('div', { className: 'sshR-panel-row-meta' },
h('span', { className: 'sshR-panel-field' },
h('span', { className: 'sshR-panel-field-label' }, t('panel.fields.projects')),
h('span', { className: 'sshR-panel-field-value' }, String(host.projectCount ?? projects.length))
),
h('span', { className: 'sshR-panel-field' },
h('span', { className: 'sshR-panel-field-label' }, t('panel.fields.service')),
h('span', { className: 'sshR-panel-field-value', 'data-tone': row.service.tone }, row.service.label)
),
h('span', { className: 'sshR-panel-field' },
h('span', { className: 'sshR-panel-field-label' }, t('panel.fields.version')),
h('span', { className: 'sshR-panel-field-value', 'data-tone': row.version.tone }, row.version.label || '—')
)
),
h('div', {
className: 'sshR-panel-row-menu',
onClick: (event) => event.stopPropagation(),
onKeyDown: (event) => event.stopPropagation()
},
h(IconBtn, {
name: 'more',
title: t('row.more'),
onClick: (event) => openMenu(event, host)
})
)
)
)
})
)
}
const footer = h('footer', { className: 'sshR-panel-bottom' },
h('button', {
type: 'button',
className: 'sshR-panel-footer-btn',
disabled: typeof openKnownHostsDialog !== 'function',
title: typeof openKnownHostsDialog === 'function' ? t('panel.knownHosts') : t('panel.knownHostsUnavailable'),
onClick: openKnownHosts
},
h(Icon, { name: 'server', size: 14 }),
h('span', null, t('panel.knownHostsCount', { count: knownCount == null ? '—' : knownCount }))
),
h('span', { className: 'sshR-panel-spacer' }),
surface !== 'settings' && openSettings
? h('button', {
type: 'button',
className: 'sshR-panel-footer-btn',
title: t('panel.settings'),
onClick: () => openSettings()
}, t('panel.settings'))
: null
)
return h('div', { ref: pageRef, className: 'sshR-panel-page' },
h('header', { className: 'sshR-panel-head' },
titleRow
),
h(ScrollArea, { className: 'sshR-panel-body' },
toolbar,
staleError,
attention.length
? h(NeedAttentionSection, {
items: attention,
expanded: ui.expandedAttention,
onOpen: (item) => onOpenDevice?.(item.hostId, item.section),
onAction: onAttentionAction,
onToggle: (value) => panelStore.setExpandedAttention(value)
})
: null,
content,
surface === 'settings' ? h(PanelPreferences, { settings, onChange: onPreferenceChange }) : null
),
footer,
menuHost && typeof AnchoredMenu === 'function'
? h(AnchoredMenu, {
open: true,
anchorRef: menuAnchorRef,
align: 'end',
width: 220,
estimatedHeight: 240,
className: 'rem-import-menu rem-device-menu',
onClose: () => setMenu(null)
},
panelRowMenuItems(snapshot, menuHost).map((item) => h(MenuItem, {
key: item.id,
icon: item.icon,
disabled: item.disabled,
disabledReason: item.disabledReason,
danger: item.danger,
onSelect: () => {
setMenu(null)
onMenuSelect(item.id)
}
}, item.label))
)
: null
)
}
Object.assign(DICT.zh, {
'settings.hostKeyAcceptNew': '首次信任',
'settings.hostKeyVerify': '严格校验',
'settings.hostKeyOff': '关闭',
'settings.hostKeyHint': '默认「首次信任」（accept-new）：首次连接会记住主机密钥，之后若发现密钥变化就拒绝连接。「严格校验」（verify）只接受已记住的密钥。只有在你完全了解风险时，才选择「关闭」（off）来关闭校验。'
})
Object.assign(DICT.en, {
'settings.hostKeyAcceptNew': 'Trust on first use',
'settings.hostKeyVerify': 'Strict',
'settings.hostKeyOff': 'Off',
'settings.hostKeyHint': 'Default "Trust on first use" (accept-new): the host key is remembered on first connect, and any later change is rejected. "Strict" (verify) accepts only an already known key. Only choose "Off" (off) if you fully understand the risk.'
})
Object.assign(DICT.zh, {
'panel.hostForm.usernameInvalid': '用户名不能包含空白字符、冒号、斜杠或 @，且长度不能超过 64 个字符。'
})
Object.assign(DICT.en, {
'panel.hostForm.usernameInvalid': 'The username cannot contain whitespace, colons, slashes or the @ sign, and must be at most 64 characters.'
})
let hostFormUid = 0
function panelHostFormValidation(form, { isCreate = false } = {}) {
const errors = {}
const value = (key) => String(form?.[key] ?? '')
const kind = form?.kind === 'wsl' || form?.kind === 'docker' ? form.kind : 'ssh'
if (form?.id && !value('name').trim()) {
errors.name = { code: 'device-name-required', message: t('settings.deviceNameRequired') }
}
if (kind === 'wsl') {
if (value('wslUser').trim() && typeof isValidWslUserClient === 'function' && !isValidWslUserClient(form.wslUser)) {
errors.wslUser = { code: 'wsl-user-invalid', message: t('z.wslInvalidUser') }
}
return errors
}
if (kind === 'docker') {
if (!value('container').trim()) errors.container = { code: 'container-required', message: t('z.dockerRequired') }
return errors
}
if (!value('host').trim()) errors.host = { code: 'host-required', message: t('z.validation.host') }
const rawPort = value('port').trim()
if (rawPort) {
const port = Number(rawPort)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
errors.port = { code: 'port-invalid', message: t('z.validation.port') }
}
}
const username = value('username').trim()
if (!username) {
errors.username = { code: 'username-required', message: t('z.validation.username') }
} else if (username.length > 64 || /[\s@:/\\]/u.test(username)) {
errors.username = { code: 'username-invalid', message: t('panel.hostForm.usernameInvalid') }
}
const authKind = form?.authKind === 'key' || form?.authKind === 'agent' ? form.authKind : 'password'
if (authKind === 'key' && !value('privateKeyPath').trim()) {
errors.privateKey = { code: 'private-key-required', message: t('z.validation.key') }
}
if (authKind === 'password' && isCreate && !value('password')) {
errors.password = { code: 'password-required', message: t('z.validation.password') }
}
return errors
}
function focusPanelHostFormError(errors, fieldId) {
if (!errors || typeof fieldId !== 'function') return ''
const order = [
['name', 'name'],
['host', 'host'],
['port', 'port'],
['username', 'username'],
['password', 'password'],
['privateKey', 'private-key'],
['wslUser', 'wsl-user'],
['container', 'container']
]
const entry = order.find(([key]) => errors[key])
if (!entry) return ''
const key = entry[0]
if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return ''
const target = document.getElementById(fieldId(entry[1]))
if (target && typeof target.focus === 'function') {
target.focus()
return key
}
return ''
}
function PanelFieldError({ id, message, code }) {
if (!message) return null
return h('p', { id, className: 'rem-field-err', role: 'alert' },
h(Icon, { name: 'alert', size: 14 }),
h('span', null, message),
code
? h('span', {
className: 'rem-pillchip',
title: code,
style: { height: '18px', padding: '0 6px', fontSize: '11px', marginLeft: 'auto', cursor: 'default' }
}, code)
: null
)
}
function panelHostServerFailure(failure) {
const info = panelErrorOf(failure)
const known = {
'host is required': { field: 'host', code: 'host-required', key: 'z.validation.host' },
'private key path is required': { field: 'privateKey', code: 'private-key-required', key: 'z.validation.key' }
}[info.message]
if (!known) return { ...info, field: '' }
return { ...info, field: known.field, code: known.code, message: t(known.key) }
}
function PanelHostForm({ mode = 'edit', host = null, onClose, onSaved } = {}) {
const initial = host && typeof hostToForm === 'function'
? hostToForm(host)
: (typeof emptyHostForm === 'function' ? emptyHostForm() : {})
const [form, setForm] = useState(initial)
const [busy, setBusy] = useState(false)
const [error, setError] = useState(null)
const [fieldErrors, setFieldErrors] = useState({})
const update = (patch) => {
setFieldErrors((old) => {
if (patch.kind || patch.authKind) return {}
const formKeys = {
name: 'name',
host: 'host',
port: 'port',
username: 'username',
password: 'password',
privateKeyPath: 'privateKey',
wslUser: 'wslUser',
container: 'container'
}
let next = old
for (const [key, errorKey] of Object.entries(formKeys)) {
if (!(key in patch) || !old[errorKey]) continue
if (next === old) next = { ...old }
delete next[errorKey]
}
return next
})
setForm((old) => ({ ...old, ...patch }))
}
const isCreate = mode === 'create'
const uidRef = useRef(0)
if (!uidRef.current) {
hostFormUid += 1
uidRef.current = hostFormUid
}
const fieldId = (name) => `sshR-host-form-${uidRef.current}-${name}`
const fieldInvalid = (key) => Boolean(fieldErrors[key])
const fieldErrorId = (key) => fieldId(`${key}-error`)
const fieldErrorNode = (key) => {
const failure = fieldErrors[key]
if (!failure) return null
return h(PanelFieldError, { id: fieldErrorId(key), message: failure.message, code: failure.code })
}
const fieldValidationProps = (key) => ({
invalid: fieldInvalid(key),
'aria-invalid': fieldInvalid(key) ? 'true' : 'false',
'aria-describedby': fieldInvalid(key) ? fieldErrorId(key) : undefined
})
const kinds = [{ value: 'ssh', label: t('z.ssh') }]
if (typeof supportsWsl === 'function' && supportsWsl()) kinds.push({ value: 'wsl', label: t('z.wsl') })
kinds.push({ value: 'docker', label: t('z.docker') })
const save = async () => {
if (busy) return
const invalid = panelHostFormValidation(form, { isCreate })
setFieldErrors(invalid)
if (Object.keys(invalid).length > 0) {
setError(null)
focusPanelHostFormError(invalid, fieldId)
return
}
setBusy(true)
setError(null)
try {
const kind = form.kind
const payload = {
id: form.id || undefined,
kind,
name: form.name || form.host || form.distro || form.container,
host: kind === 'wsl' ? form.distro : kind === 'docker' ? form.container : form.host,
port: Number(form.port) || 22,
username: kind === 'wsl' ? form.wslUser : form.username,
user: kind === 'docker' ? form.username : form.wslUser,
distro: form.distro,
container: form.container,
image: form.image,
auth: form.authKind === 'agent'
? { kind: 'agent' }
: form.authKind === 'key'
? { kind: 'key', privateKeyPath: form.privateKeyPath, passphrase: form.passphrase || undefined }
: { kind: 'password', password: form.password || undefined },
defaultPath: form.defaultPath || '~',
hostKeyMode: form.hostKeyMode || 'accept-new'
}
await panelStore.saveHost(payload)
onSaved?.()
onClose?.()
} catch (failure) {
const mapped = panelHostServerFailure(failure)
setError(mapped)
if (mapped.field) {
const next = { [mapped.field]: { code: mapped.code, message: mapped.message } }
setFieldErrors(next)
focusPanelHostFormError(next, fieldId)
}
} finally {
setBusy(false)
}
}
return h(Modal, {
open: true,
width: 560,
title: isCreate ? t('panel.new') : t('settings.editConnectionTitle'),
subtitle: isCreate ? undefined : t('settings.editConnectionDescription'),
onClose: () => { if (!busy) onClose?.() },
footer: [
h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, onClick: () => onClose?.() }, t('settings.cancel')),
h(Btn, { key: 'save', kind: 'primary', loading: busy, onClick: () => void save() }, busy ? t('settings.saving') : t('settings.saveChanges'))
]
},
h('div', { className: 'sshR-panel-form' },
error ? h(ErrorRow, { message: error.message, detail: error.hint, code: error.code }) : null,
isCreate
? h(Field, { label: t('z.type') }, h(SegmentedControl, {
options: kinds,
value: form.kind,
label: t('z.type'),
onChange: (kind) => update({ kind })
}))
: null,
h('div', { className: 'sshR-panel-form-stack' },
h(Field, { label: t('settings.deviceName'), htmlFor: fieldId('name') },
h(Input, {
id: fieldId('name'),
value: form.name || '',
autoFocus: isCreate,
onChange: (value) => update({ name: value }),
...fieldValidationProps('name')
}),
fieldErrorNode('name')
),
form.kind === 'ssh'
? h('div', { className: 'sshR-panel-form-grid sshR-panel-form-grid-port' },
h(Field, { label: t('settings.host'), htmlFor: fieldId('host') },
h(Input, {
id: fieldId('host'),
value: form.host || '',
placeholder: t('z.hostPlaceholder'),
onChange: (value) => update({ host: value }),
...fieldValidationProps('host')
}),
fieldErrorNode('host')
),
h(Field, { label: t('settings.port'), htmlFor: fieldId('port') },
h(Input, {
id: fieldId('port'),
value: form.port || '',
inputMode: 'numeric',
placeholder: '22',
onChange: (value) => update({ port: value }),
...fieldValidationProps('port')
}),
fieldErrorNode('port')
)
)
: null
),
form.kind === 'wsl' && (typeof supportsWsl !== 'function' || supportsWsl())
? h('div', { className: 'sshR-panel-form-grid' },
h(Field, { label: t('z.wslDistro'), htmlFor: fieldId('wsl-distro') },
h(Input, {
id: fieldId('wsl-distro'),
value: form.distro || '',
placeholder: t('z.wslDefaultDistro'),
onChange: (value) => update({ distro: value })
})
),
h(Field, { label: t('z.wslUser'), htmlFor: fieldId('wsl-user') },
h(Input, {
id: fieldId('wsl-user'),
value: form.wslUser || '',
placeholder: t('z.wslDefaultUser'),
onChange: (value) => update({ wslUser: value }),
...fieldValidationProps('wslUser')
}),
fieldErrorNode('wslUser')
)
)
: null,
form.kind === 'docker'
? h(Field, { label: t('z.dockerContainer'), htmlFor: fieldId('container') },
h(Input, {
id: fieldId('container'),
value: form.container || '',
placeholder: t('z.dockerContainerPlaceholder'),
onChange: (value) => update({ container: value }),
...fieldValidationProps('container')
}),
fieldErrorNode('container')
)
: null,
form.kind === 'ssh'
? h(Field, { label: t('settings.username'), htmlFor: fieldId('username') },
h(Input, {
id: fieldId('username'),
value: form.username || '',
placeholder: t('z.usernamePlaceholder'),
onChange: (value) => update({ username: value }),
...fieldValidationProps('username')
}),
fieldErrorNode('username')
)
: null,
form.kind === 'ssh'
? h(Field, { label: t('z.auth') }, h(SegmentedControl, {
options: [
{ value: 'password', label: t('z.password') },
{ value: 'key', label: t('z.privateKey') },
{ value: 'agent', label: t('z.authAgent') }
],
value: form.authKind,
label: t('z.auth'),
onChange: (authKind) => update({ authKind })
}))
: null,
form.kind === 'ssh' && form.authKind === 'agent'
? h('p', { className: 'rem-hint' }, t('z.authAgentHint'))
: null,
form.kind === 'ssh' && form.authKind === 'password'
? h(Field, { label: t('z.password'), htmlFor: fieldId('password') },
h(PasswordInput, {
id: fieldId('password'),
value: form.password || '',
placeholder: form.id ? t('settings.keepSavedSecret') : t('z.passwordPlaceholder'),
onChange: (value) => update({ password: value }),
...fieldValidationProps('password')
}),
fieldErrorNode('password')
)
: null,
form.kind === 'ssh' && form.authKind === 'key'
? h('div', { className: 'sshR-panel-form-grid' },
h(Field, { label: t('z.privateKey'), htmlFor: fieldId('private-key') },
h(Input, {
id: fieldId('private-key'),
value: form.privateKeyPath || '',
placeholder: t('z.keyPlaceholder'),
onChange: (value) => update({ privateKeyPath: value }),
...fieldValidationProps('privateKey')
}),
fieldErrorNode('privateKey')
),
h(Field, { label: t('z.passphrase'), htmlFor: fieldId('passphrase') },
h(PasswordInput, {
id: fieldId('passphrase'),
value: form.passphrase || '',
placeholder: t('z.passphrasePlaceholder'),
onChange: (value) => update({ passphrase: value })
})
)
)
: null,
form.kind === 'ssh'
? h(Field, { label: t('settings.hostKey') }, h(SegmentedControl, {
options: [
{ value: 'accept-new', label: t('settings.hostKeyAcceptNew') },
{ value: 'verify', label: t('settings.hostKeyVerify') },
{ value: 'off', label: t('settings.hostKeyOff') }
],
value: form.hostKeyMode || 'accept-new',
label: t('settings.hostKey'),
onChange: (hostKeyMode) => update({ hostKeyMode })
}))
: null,
form.kind === 'ssh'
? h('p', { className: 'rem-hint' }, t('settings.hostKeyHint'))
: null
)
)
}
const PANEL_FLASH_MS = 3200
const PANEL_FLASH_ERROR_MS = 8000
function PanelRoot({
surface = 'settings',
openPanel,
openNativeWorkspace,
openSettings,
refreshToken = 0,
onChanged
} = {}) {
const snapshot = usePanelSurface()
const ui = usePanelUiState()
const platform = useBackendPlatform()
const [form, setForm] = useState(null)
const [removeHost, setRemoveHost] = useState(null)
const [confirmAction, setConfirmAction] = useState(null)
const [job, setJob] = useState(null)
const [diagHost, setDiagHost] = useState(null)
const [flash, setFlash] = useState('')
const [flashSticky, setFlashSticky] = useState(false)
const [busy, setBusy] = useState(false)
const [modalError, setModalError] = useState(null)
useEffect(() => {
let alive = true
api('GET', '/ssh-remote/discover?kind=none')
.then((data) => {
if (alive && data?.platform) setBackendPlatform(data.platform)
})
.catch(() => {})
return () => { alive = false }
}, [refreshToken])
useEffect(() => {
if (surface !== 'main' && surface !== 'sidebar') return
if (panelStore.hasRecentNavigation(2000)) return
if (panelStore.getState().view === 'detail') panelStore.showList()
}, [surface])
useEffect(() => {
if (!flash) return undefined
const timer = setTimeout(() => setFlash(''), flashSticky ? PANEL_FLASH_ERROR_MS : PANEL_FLASH_MS)
return () => clearTimeout(timer)
}, [flash, flashSticky])
const flashError = (failure) => {
const info = panelErrorOf(failure)
setFlashSticky(true)
setFlash(info.hint ? `${info.message} · ${info.hint}` : info.message)
}
const showFlash = (message) => {
setFlashSticky(false)
setFlash(String(message || ''))
}
const refreshRows = () => {
if (typeof loadRowMeta === 'function') {
Promise.resolve(loadRowMeta(true))
.then(() => {
if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate(true)
})
.catch(() => {})
}
onChanged?.()
}
const settings = panelSettingsOf(snapshot)
const selectedHost = panelHostOf(snapshot, ui.selectedDeviceId)
const openCreate = () => { setModalError(null); setForm({ mode: 'create', host: null }) }
const openEdit = (host) => { setModalError(null); setForm({ mode: 'edit', host }) }
const openRemove = (host) => { setModalError(null); setRemoveHost(host) }
const openAction = (host, op) => { setModalError(null); setConfirmAction({ host, op }) }
const actionTitle = (op) => op === 'stop'
? t('device.stopRemoteService')
: op === 'restart'
? t('device.restartRemoteService')
: op === 'reinstall'
? t('device.reinstallRemoteService')
: op === 'connect'
? t('device.connect')
: t('device.disconnect')
const runHostAction = async (host, op) => {
setBusy(true)
setModalError(null)
try {
const result = await panelStore.hostAction(host.id, op, {
version: panelExpectedVersion(settings) || undefined
})
if (result?.jobId && typeof JobModal === 'function') {
setJob({ jobId: result.jobId, title: actionTitle(op), hostId: host.id })
} else {
refreshRows()
}
if ((op === 'connect' || op === 'reconnect') && typeof requestForwardsAutostart === 'function') {
requestForwardsAutostart(host.id)
}
} catch (failure) {
setModalError(panelErrorOf(failure))
flashError(failure)
} finally {
setBusy(false)
}
}
const remove = async () => {
if (!removeHost || busy) return
setBusy(true)
setModalError(null)
try {
const hostId = removeHost.id
await panelStore.deleteHost(hostId)
setRemoveHost(null)
if (panelStore.getState().selectedDeviceId === hostId) panelStore.showList()
refreshRows()
} catch (failure) {
setModalError(panelErrorOf(failure))
} finally {
setBusy(false)
}
}
const setDefault = async (host) => {
if (!host || busy) return
setBusy(true)
try {
await api('POST', '/ssh-remote/hosts/default', { id: host.id })
await panelStore.refresh({ force: true })
refreshRows()
} catch (failure) {
flashError(failure)
} finally {
setBusy(false)
}
}
const openTerminal = (host) => {
const workspace = panelProjectsOf(snapshot, host.id)[0]
try {
panelStore.openTerminal({
hostId: host.id,
cwd: workspace?.remotePath || host.defaultPath || '~'
})
} catch (failure) {
flashError(failure)
}
}
const openImport = async () => {
if (typeof openImportDialog === 'function') {
try {
await openImportDialog({ mode: 'add' })
await panelStore.refresh({ force: true })
refreshRows()
} catch (failure) {
flashError(failure)
}
return
}
showFlash(t('panel.importUnavailable'))
openCreate()
}
const onAttentionAction = async (item) => {
const host = panelHostOf(snapshot, item.hostId)
if (!host) return
if (item.action === 'retry' || item.action === 'reconnect') {
await runHostAction(host, 'connect')
return
}
if (item.action === 'update') {
openAction(host, 'reinstall')
return
}
panelStore.navigate({ deviceId: host.id, section: item.section || 'service' })
}
const updatePreference = async (key, value) => {
try {
await panelStore.updateSettings({ [key]: value })
} catch (failure) {
flashError(failure)
}
}
const confirmConfig = confirmAction
? confirmAction.op === 'stop'
? {
title: t('device.stopRemoteServiceTitle'),
description: t('device.stopRemoteServiceDescription'),
confirm: t('device.stopRemoteService'),
danger: true
}
: confirmAction.op === 'restart'
? {
title: t('device.restartRemoteServiceTitle'),
description: t('device.restartRemoteServiceDescription'),
confirm: t('device.restartRemoteService'),
danger: false
}
: {
title: t('device.reinstallRemoteServiceTitle'),
description: t('device.reinstallRemoteServiceDescription', {
source: typeof targetLabelFor === 'function' ? targetLabelFor(confirmAction.host) : '',
version: panelExpectedVersion(settings)
}),
confirm: t('device.reinstallRemoteServiceConfirm'),
danger: false
}
: null
const page = ui.view === 'detail' && ui.selectedDeviceId
? h(DeviceDetail, {
hostId: ui.selectedDeviceId,
section: ui.section,
onBack: () => panelStore.showList(),
onEdit: openEdit,
onDelete: openRemove,
onSetDefault: setDefault,
onDiagnostics: (host) => setDiagHost(host),
onHostAction: (host, op) => void runHostAction(host, op),
onConfirmAction: (host, op) => openAction(host, op),
onFlash: (message) => showFlash(message),
openNativeWorkspace,
afterHideProject: refreshRows
})
: h(PanelList, {
surface,
snapshot,
onCreate: openCreate,
onEdit: openEdit,
onDelete: openRemove,
onImport: openImport,
onOpenDevice: (deviceId, section) => panelStore.navigate({ deviceId, section: section || '' }),
onAttentionAction,
onOpenTerminal: openTerminal,
onDismissOnboarding: () => void updatePreference('onboarded', true),
onPreferenceChange: updatePreference,
onFlash: (message) => showFlash(message),
openSettings
})
const formModal = form
? h(PanelHostForm, {
mode: form.mode,
host: form.host,
onClose: () => setForm(null),
onSaved: () => { setForm(null); refreshRows() }
})
: null
const removeModal = removeHost
? h(Modal, {
open: true,
title: t('device.removeDeviceTitle'),
onClose: () => { if (!busy) setRemoveHost(null) },
footer: [
h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, autoFocus: true, onClick: () => setRemoveHost(null) }, t('settings.cancel')),
h(Btn, { key: 'remove', kind: 'danger', loading: busy, onClick: () => void remove() }, t('device.removeDevice'))
]
},
h('p', { className: 'sshR-panel-modal-desc' }, t('device.removeDeviceDescription')),
modalError ? h(ErrorRow, { message: modalError.message, detail: modalError.hint, code: modalError.code }) : null
)
: null
const actionModal = confirmAction && confirmConfig
? h(Modal, {
open: true,
title: confirmConfig.title,
onClose: () => { if (!busy) setConfirmAction(null) },
footer: [
h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, autoFocus: true, onClick: () => setConfirmAction(null) }, t('settings.cancel')),
h(Btn, {
key: 'run',
kind: confirmConfig.danger ? 'danger' : 'primary',
loading: busy,
onClick: () => {
const pending = confirmAction
setConfirmAction(null)
void runHostAction(pending.host, pending.op)
}
}, confirmConfig.confirm)
]
},
h('p', { className: 'sshR-panel-modal-desc' }, confirmConfig.description),
modalError ? h(ErrorRow, { message: modalError.message, detail: modalError.hint, code: modalError.code }) : null
)
: null
const diagModal = diagHost && typeof DiagnosticsDialog === 'function'
? h(DiagnosticsDialog, {
host: diagHost,
onClose: () => setDiagHost(null)
})
: null
return h('div', {
className: 'sshR-panel-root',
'data-surface': surface,
'data-platform': platform || undefined
},
h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' }, flash),
flash ? h('div', { className: 'sshR-panel-flash', 'aria-hidden': 'true' }, flash) : null,
h('div', { className: 'sshR-panel-main' },
page,
job && typeof JobModal === 'function'
? h(JobModal, {
jobId: job.jobId,
title: job.title,
onClose: () => { setJob(null); void panelStore.refresh({ force: true }); refreshRows() },
onDone: async () => {
await panelStore.refresh({ force: true })
const finished = panelHostOf(panelStore.getSnapshot(), job.hostId)
if (finished && typeof syncForwardsAutostart === 'function') {
try {
syncForwardsAutostart(finished)
} catch {
}
}
refreshRows()
}
})
: null
),
formModal,
removeModal,
actionModal,
diagModal
)
}
function HostsPane(props = {}) {
return h(PanelRoot, { ...props, surface: props.surface || 'settings' })
}
Object.assign(DICT.zh, {
'panel.projects.openUnavailable': '暂时不能打开：这个项目还没有在 DSH 里建立工作区'
})
Object.assign(DICT.en, {
'panel.projects.openUnavailable': 'Cannot open yet: this project has no DSH workspace'
})
function PanelDisclosure({ title, open, onToggle, children, className, count } = {}) {
return h('div', { className: `sshR-panel-disclosure${className ? ` ${className}` : ''}` },
h('button', {
type: 'button',
className: 'sshR-panel-disclosure-head',
'aria-expanded': open ? 'true' : 'false',
onClick: onToggle
},
h(Icon, { name: open ? 'chevronDown' : 'chevronRight', size: 12 }),
h('span', { className: 'sshR-panel-disclosure-title' }, title),
count != null ? h('span', { className: 'sshR-panel-disclosure-count' }, String(count)) : null
),
open ? h('div', { className: 'sshR-panel-disclosure-body' }, children) : null
)
}
function DeviceHeader({ host, workspaces = [], expectedVersion = '', onAction } = {}) {
const [menuOpen, setMenuOpen] = useState(false)
const menuAnchorRef = useRef(null)
if (!host) return null
const presence = panelPresence(host, workspaces)
const version = panelVersionState(host, workspaces, expectedVersion)
const lastOnline = host.lastOnlineAt ? fmtRelative(host.lastOnlineAt) : ''
const routes = Array.isArray(host.routes) ? host.routes.length : 0
const menuItems = [
{ id: 'edit', label: t('device.edit'), icon: h(Icon, { name: 'edit', size: 14 }) },
{ id: 'diagnostics', label: t('device.diagnostics'), icon: h(Icon, { name: 'search', size: 14 }) },
{ id: 'copy-id', label: t('device.copyDeviceId'), icon: h(Icon, { name: 'copy', size: 14 }) },
host.isDefault ? null : { id: 'set-default', label: t('settings.setDefault'), icon: h(Icon, { name: 'pin', size: 14 }) },
presence.online
? { id: 'disconnect', label: t('device.disconnect'), icon: h(Icon, { name: 'power', size: 14 }) }
: { id: 'connect', label: t('device.connect'), icon: h(Icon, { name: 'power', size: 14 }) },
{ id: 'restart', label: t('device.restartRemoteService'), icon: h(Icon, { name: 'rotate', size: 14 }) },
host.serviceState === 'stopped'
? null
: { id: 'stop', label: t('device.stopRemoteService'), icon: h(Icon, { name: 'power', size: 14 }), danger: true },
{ id: 'reinstall', label: t('device.reinstallRemoteService'), icon: h(Icon, { name: 'rotate', size: 14 }) },
{ id: 'delete', label: t('device.removeDevice'), icon: h(Icon, { name: 'trash', size: 14 }), danger: true }
].filter(Boolean)
return h('section', { className: 'sshR-panel-device', 'aria-label': host.name },
h('div', { className: 'sshR-panel-device-row' },
h('span', { className: 'sshR-panel-device-icon', 'data-tone': presence.tone },
h(Icon, { name: typeof kindIconName === 'function' ? kindIconName(host.kind) : 'server', size: 16 })
),
h('span', { className: 'sshR-panel-device-name' }, host.name),
host.isDefault ? h(Tag, { tone: 'neutral' }, t('panel.defaultTag')) : null,
h('span', { className: 'sshR-panel-state', 'data-tone': presence.tone },
h(StateDot, { tone: presence.tone, size: 8 }),
h('span', { className: 'sshR-panel-state-label' }, presence.label)
)
),
h('div', { className: 'sshR-panel-device-main' },
h('div', { className: 'sshR-panel-device-line' },
h('span', { className: 'sshR-mono sshR-truncate' }, typeof targetLabelFor === 'function' ? targetLabelFor(host) : ''),
typeof kindLabel === 'function' && host.kind !== 'ssh' ? h('span', { className: 'sshR-caption' }, kindLabel(host.kind)) : null,
routes > 1 ? h('span', { className: 'sshR-caption' }, `· ${t('panel.routesCount', { count: routes })}`) : null
),
h('div', { className: 'sshR-panel-device-line sshR-caption' },
version.label
? h('span', { 'data-tone': version.tone }, version.label)
: h('span', null, '—'),
h('span', null, lastOnline ? `· ${t('device.lastOnline', { time: lastOnline })}` : '')
)
),
h('div', { className: 'sshR-panel-device-actions' },
h(Btn, {
kind: 'primary',
size: 'sm',
title: t('panel.detail.openTerminal'),
onClick: () => onAction?.('terminal')
}, h(Icon, { name: 'terminal', size: 14 }), t('panel.detail.openTerminal')),
h(IconBtn, {
name: 'more',
title: t('row.more'),
onClick: (event) => {
const anchor = event?.currentTarget || event?.target
if (!anchor) return
menuAnchorRef.current = anchor
setMenuOpen(true)
}
})
),
menuOpen && typeof AnchoredMenu === 'function'
? h(AnchoredMenu, {
open: true,
anchorRef: menuAnchorRef,
align: 'end',
width: 240,
estimatedHeight: 320,
className: 'rem-import-menu rem-device-menu',
onClose: () => setMenuOpen(false)
},
menuItems.map((item) => h(MenuItem, {
key: item.id,
icon: item.icon,
danger: item.danger,
onSelect: () => {
setMenuOpen(false)
onAction?.(item.id)
}
}, item.label))
)
: null
)
}
function projectOpenHint(workspace, sectionUid, index) {
const canOpen = Boolean(workspace?.nativeWorkspaceId)
return {
canOpen,
hintId: canOpen ? '' : `sshR-panel-project-open-hint-${sectionUid}-${index}`
}
}
let projectsSectionUid = 0
function ProjectsSection({
host,
workspaces = [],
onOpenWorkspace,
onOpenTerminal,
onOpenFiles,
onNewTask,
onOpenTerminalHome,
onAction,
onRename,
onRemove,
onFlash
} = {}) {
const [expanded, setExpanded] = useState(false)
const [menuOpen, setMenuOpen] = useState(false)
const [menuWorkspaceId, setMenuWorkspaceId] = useState('')
const menuAnchorRef = useRef(null)
const [renaming, setRenaming] = useState(null)
const [renameValue, setRenameValue] = useState('')
const [removing, setRemoving] = useState(null)
const [busy, setBusy] = useState(false)
const [error, setError] = useState(null)
const sectionUidRef = useRef(0)
if (!sectionUidRef.current) {
projectsSectionUid += 1
sectionUidRef.current = projectsSectionUid
}
const projects = workspaces
const shown = expanded ? projects : projects.slice(0, 5)
const menuProject = projects.find((workspace) => workspace.id === menuWorkspaceId) || null
const run = async (task) => {
setBusy(true)
setError(null)
try {
await task()
return true
} catch (failure) {
setError(panelErrorOf(failure))
return false
} finally {
setBusy(false)
}
}
const saveRename = async () => {
if (!renaming) return
const ok = await run(() => onRename?.(renaming, renameValue.trim()))
if (ok) setRenaming(null)
}
return h('section', { className: 'sshR-panel-section', 'aria-label': t('panel.section.projects') },
h('div', { className: 'sshR-section-head' },
h('h3', null, t('panel.section.projects')),
h('span', { className: 'sshR-panel-spacer' }),
projects.length > 5
? h('button', {
type: 'button',
className: 'sshR-panel-linkbtn',
'aria-expanded': expanded ? 'true' : 'false',
onClick: () => setExpanded((value) => !value)
}, expanded ? t('device.showLessProjects') : t('device.showAllProjects', { count: projects.length }))
: null
),
error
? h(ErrorRow, { message: error.message, detail: [errorDetailOf(error), error.hint].filter(Boolean).join(' · '), code: error.code, onRetry: null })
: null,
projects.length === 0
? h('div', { className: 'sshR-panel-empty-wrap' },
h(EmptyState, {
icon: h(Icon, { name: 'folder', size: 20 }),
title: t('panel.projects.empty'),
hint: t('panel.projects.emptyHint'),
action: typeof onOpenTerminalHome === 'function'
? h(Btn, {
key: 'terminal',
kind: 'outline',
size: 'sm',
onClick: () => onOpenTerminalHome()
}, t('panel.detail.openTerminal'))
: null
})
)
: h('ul', { className: 'sshR-panel-project-list', role: 'list' },
shown.map((workspace, index) => {
const status = workspace.status?.state
const lastOpened = workspace.lastOpenedAt ? fmtRelative(workspace.lastOpenedAt) : ''
const openState = projectOpenHint(workspace, sectionUidRef.current, index)
return h('li', { key: workspace.id, role: 'listitem', className: 'sshR-panel-project' },
h('button', {
type: 'button',
className: 'sshR-panel-project-main',
title: workspace.remotePath || '',
onClick: () => onOpenWorkspace?.(workspace)
},
h('span', { className: 'sshR-panel-project-name' },
h(Icon, { name: 'folder', size: 14 }),
workspace.pinned ? h(Icon, { name: 'pin', size: 12 }) : null,
h('span', { className: 'sshR-truncate' }, workspace.name)
),
h('span', { className: 'sshR-panel-project-path sshR-caption' },
workspace.remotePath
? h(PathLabel, { path: workspace.remotePath, mono: true })
: '—'
),
h('span', { className: 'sshR-panel-project-meta' },
status
? h('span', { 'data-tone': status === 'error' ? 'error' : status === 'running' ? 'success' : undefined }, stateLabel(status))
: null,
h('span', null, lastOpened ? t('panel.projects.lastOpened', { time: lastOpened }) : t('panel.projects.never'))
),
openState.hintId
? h('span', { id: openState.hintId, className: 'sshR-caption' }, t('panel.projects.openUnavailable'))
: null
),
h('span', { className: 'sshR-panel-project-actions' },
h(Btn, {
kind: 'ghost',
size: 'sm',
title: openState.canOpen ? t('panel.projects.open') : undefined,
disabled: !openState.canOpen,
'aria-describedby': openState.hintId || undefined,
onClick: () => onOpenWorkspace?.(workspace)
}, t('panel.projects.open')),
h(IconBtn, {
name: 'terminal',
title: t('panel.projects.terminal'),
onClick: () => onOpenTerminal?.(workspace)
}),
h(IconBtn, {
name: 'folder',
title: t('row.viewFiles'),
onClick: () => onOpenFiles?.(workspace)
}),
h(IconBtn, {
name: 'more',
title: t('panel.projects.more'),
onClick: (event) => {
const anchor = event?.currentTarget || event?.target
if (!anchor) return
menuAnchorRef.current = anchor
setMenuWorkspaceId(workspace.id)
setMenuOpen(true)
}
})
)
)
})
),
menuProject && menuOpen && typeof AnchoredMenu === 'function'
? h(AnchoredMenu, {
open: true,
anchorRef: menuAnchorRef,
align: 'end',
width: 200,
estimatedHeight: 260,
className: 'rem-import-menu rem-device-menu',
onClose: () => setMenuOpen(false)
},
[
{ id: 'rename', label: t('panel.projects.rename'), icon: h(Icon, { name: 'edit', size: 14 }) },
{ id: 'pin', label: menuProject.pinned ? t('panel.projects.unpin') : t('panel.projects.pin'), icon: h(Icon, { name: 'pin', size: 14 }) },
menuProject.nativeHidden === true
? { id: 'reveal', label: t('panel.projects.reveal'), icon: h(Icon, { name: 'eye', size: 14 }) }
: { id: 'hide', label: t('panel.projects.hide'), icon: h(Icon, { name: 'eyeOff', size: 14 }) },
menuProject.nativeWorkspaceId
? { id: 'new-task', label: t('row.newTask'), icon: h(Icon, { name: 'terminal', size: 14 }) }
: null,
{ id: 'remove', label: t('panel.projects.remove'), icon: h(Icon, { name: 'trash', size: 14 }), danger: true }
].filter(Boolean).map((item) => h(MenuItem, {
key: item.id,
icon: item.icon,
danger: item.danger,
onSelect: () => {
const project = menuProject
setMenuOpen(false)
if (!project) return
if (item.id === 'rename') {
setRenameValue(project.name || '')
setRenaming(project)
return
}
if (item.id === 'remove') {
setRemoving(project)
return
}
if (item.id === 'pin') void run(() => onAction?.('pin', project, !project.pinned))
else if (item.id === 'hide') void run(() => onAction?.('hide', project))
else if (item.id === 'reveal') void run(() => onAction?.('reveal', project))
else if (item.id === 'new-task') {
if (typeof startNativeSession === 'function') startNativeSession(project.nativeWorkspaceId)
else onFlash?.(t('panel.section.unavailable', { name: t('row.newTask') }))
}
}
}, item.label))
)
: null,
renaming
? h(Modal, {
open: true,
title: t('panel.projects.renameTitle'),
onClose: () => { if (!busy) setRenaming(null) },
footer: [
h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, onClick: () => setRenaming(null) }, t('settings.cancel')),
h(Btn, { key: 'save', kind: 'primary', loading: busy, onClick: () => void saveRename() }, t('settings.saveChanges'))
]
},
h('div', { className: 'sshR-panel-form' },
h(Field, { label: t('panel.projects.renameLabel') },
h(Input, {
value: renameValue,
autoFocus: true,
onChange: (value) => setRenameValue(value),
onKeyDown: (event) => { if (event.key === 'Enter') void saveRename() }
})
)
)
)
: null,
removing
? h(Modal, {
open: true,
title: t('panel.projects.removeTitle'),
onClose: () => { if (!busy) setRemoving(null) },
footer: [
h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, onClick: () => setRemoving(null) }, t('settings.cancel')),
h(Btn, {
key: 'remove',
kind: 'danger',
loading: busy,
onClick: () => {
const project = removing
void run(() => onRemove?.(project)).then((ok) => { if (ok) setRemoving(null) })
}
}, t('panel.projects.remove'))
]
},
h('p', { className: 'sshR-panel-modal-desc' }, t('panel.projects.removeBody', { device: host?.name || '' }))
)
: null
)
}
function deviceInfoLogs(data) {
if (Array.isArray(data?.logs)) return data.logs.slice(-20)
if (Array.isArray(data?.host?.logs)) return data.host.logs.slice(-20)
return []
}
function DeviceLogs({ host, info, onFlash } = {}) {
const [open, setOpen] = useState(false)
const logs = Array.isArray(info?.logs) ? info.logs.slice(-20) : []
return h('div', { className: 'sshR-panel-logs-wrap' },
h(PanelDisclosure, {
title: t('device.recentLog'),
open,
count: logs.length,
onToggle: () => setOpen((value) => !value)
},
info?.error
? h(ErrorRow, { message: info.error.message, detail: [errorDetailOf(info.error), info.error.hint].filter(Boolean).join(' · '), code: info.error.code })
: logs.length === 0
? h('p', { className: 'sshR-caption' }, t('device.noLogs'))
: h('ul', { className: 'sshR-panel-log-list', role: 'list' },
logs.map((row, index) => {
const level = row.level === 'error' ? 'error' : row.level === 'warn' ? 'warn' : 'info'
return h('li', {
key: `${row.timestamp || ''}-${index}`,
role: 'listitem',
className: 'sshR-panel-log',
'data-tone': level
},
h('span', { className: 'sshR-panel-log-time' }, typeof formatLogClock === 'function' ? formatLogClock(row.timestamp) : ''),
h('span', { className: 'sshR-panel-log-text' }, String(row.message || ''))
)
})
)
)
)
}
function DangerZone({ host, onRemoved } = {}) {
const [open, setOpen] = useState(false)
const [confirming, setConfirming] = useState(false)
const [busy, setBusy] = useState(false)
const [error, setError] = useState(null)
const remove = async () => {
setBusy(true)
setError(null)
try {
await panelStore.deleteHost(host.id)
setConfirming(false)
onRemoved?.()
} catch (failure) {
setError(panelErrorOf(failure))
} finally {
setBusy(false)
}
}
return h('section', { className: 'sshR-panel-section sshR-panel-danger', 'aria-label': t('panel.danger.title') },
h(PanelDisclosure, {
title: t('panel.danger.title'),
open,
onToggle: () => setOpen((value) => !value)
},
h('div', { className: 'sshR-panel-danger-body' },
h('p', { className: 'sshR-panel-danger-desc' }, t('panel.danger.description')),
h('div', { className: 'sshR-panel-danger-actions' },
h(Btn, {
kind: 'danger',
size: 'sm',
loading: busy,
onClick: () => setConfirming(true)
}, t('panel.danger.delete'))
)
)
),
confirming
? h(Modal, {
open: true,
title: t('device.removeDeviceTitle'),
onClose: () => { if (!busy) setConfirming(false) },
footer: [
h(Btn, { key: 'cancel', kind: 'outline', disabled: busy, autoFocus: true, onClick: () => setConfirming(false) }, t('settings.cancel')),
h(Btn, { key: 'remove', kind: 'danger', loading: busy, onClick: () => void remove() }, t('device.removeDevice'))
]
},
h('p', { className: 'sshR-panel-modal-desc' }, t('device.removeDeviceDescription')),
error ? h(ErrorRow, { message: error.message, detail: [errorDetailOf(error), error.hint].filter(Boolean).join(' · '), code: error.code }) : null
)
: null
)
}
let panelDetailFocusReturn = null
const PANEL_DETAIL_FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
const PANEL_DETAIL_OVERLAY_SELECTOR = '[data-rem-popover="true"],.sshR-select-popup,.rem-overlay'
const PANEL_DETAIL_DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"]'
function panelElementVisible(node) {
if (!node || typeof node !== 'object') return false
try {
if (typeof node.checkVisibility === 'function') return node.checkVisibility()
if (typeof node.getClientRects === 'function') return node.getClientRects().length > 0
} catch {
return true
}
return true
}
function panelDetailOverlayOpen(page) {
if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return false
const root = page || null
for (const node of document.querySelectorAll(PANEL_DETAIL_OVERLAY_SELECTOR)) {
if (root && typeof root.contains === 'function' && root.contains(node)) return true
}
for (const dialog of document.querySelectorAll(PANEL_DETAIL_DIALOG_SELECTOR)) {
if (!panelElementVisible(dialog)) continue
if (root && typeof dialog.contains === 'function' && dialog.contains(root)) continue
return true
}
return false
}
function panelTakeDetailFocusReturn() {
const pending = panelDetailFocusReturn
panelDetailFocusReturn = null
return pending
}
function DeviceDetail({
hostId,
section = '',
onBack,
onEdit,
onDelete,
onSetDefault,
onDiagnostics,
onHostAction,
onConfirmAction,
onFlash,
openNativeWorkspace,
afterHideProject
} = {}) {
const snapshot = usePanelSnapshot()
const [info, setInfo] = useState({ status: 'idle', host: null, logs: [], error: null })
const [target, setTarget] = useState('')
const [logsTick, setLogsTick] = useState(0)
const sectionRefs = useRef(new Map())
const anchorCallbacks = useRef(new Map())
const pageRef = useRef(null)
const snapshotHost = panelHostOf(snapshot, hostId)
const workspaces = snapshot.data ? panelProjectsOf(snapshot, hostId) : []
const host = snapshotHost ? { ...(info.host || {}), ...snapshotHost } : (info.host || null)
useEffect(() => {
if (!hostId) return undefined
let alive = true
setInfo({ status: 'loading', host: null, logs: [], error: null })
api('GET', `/ssh-remote/hosts/info?id=${encodeURIComponent(hostId)}`)
.then((data) => {
if (!alive) return
setInfo({
status: 'ready',
host: data?.host || null,
logs: deviceInfoLogs(data),
error: data?.error ? panelErrorOf(data.error) : null
})
})
.catch((failure) => {
if (!alive) return
setInfo({ status: 'error', host: null, logs: [], error: panelErrorOf(failure) })
})
return () => { alive = false }
}, [hostId, logsTick])
useEffect(() => () => {
sectionRefs.current.clear()
anchorCallbacks.current.clear()
}, [])
useEffect(() => {
if (!section || !host) return undefined
const node = sectionRefs.current.get(section)
if (!node) return undefined
const reduced = typeof window !== 'undefined'
&& window.matchMedia
&& window.matchMedia('(prefers-reduced-motion: reduce)').matches
try {
node.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
} catch {
}
setTarget(section)
const timer = setTimeout(() => setTarget(''), 600)
return () => clearTimeout(timer)
}, [section, hostId, Boolean(host)])
useEffect(() => {
if (typeof document === 'undefined') return undefined
if (typeof panelStore.hasRecentNavigation === 'function' && !panelStore.hasRecentNavigation()) return undefined
const page = pageRef.current
if (!page) return undefined
const first = typeof page.querySelector === 'function' ? page.querySelector(PANEL_DETAIL_FOCUSABLE) : null
const target = first && typeof first.focus === 'function' ? first : page
if (target && typeof target.focus === 'function') target.focus()
return undefined
}, [hostId])
useEffect(() => () => {
const view = typeof panelStore.getState === 'function' ? panelStore.getState().view : ''
if (view === 'list') panelDetailFocusReturn = { hostId }
}, [hostId])
useEffect(() => {
if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return undefined
const onKeyDown = (event) => {
if (!event || event.key !== 'Escape' || event.repeat || event.isComposing) return
if (event.defaultPrevented) return
if (panelDetailOverlayOpen(pageRef.current)) return
if (typeof event.preventDefault === 'function') event.preventDefault()
if (typeof onBack === 'function') onBack()
else panelStore.showList()
}
document.addEventListener('keydown', onKeyDown)
return () => document.removeEventListener('keydown', onKeyDown)
}, [hostId])
const anchorRef = (key) => {
const existing = anchorCallbacks.current.get(key)
if (existing) return existing
const callback = (node) => {
if (node) sectionRefs.current.set(key, node)
else sectionRefs.current.delete(key)
}
anchorCallbacks.current.set(key, callback)
return callback
}
const openWorkspaceInDsh = (workspace) => {
const workspaceId = workspace?.nativeWorkspaceId
if (!workspaceId) {
onFlash?.(t('z.openFailed'))
return
}
if (openNativeWorkspace?.(workspaceId)) return
try {
const ui = runtimeCtx?.get?.('uiWorkspace')
if (ui && typeof ui.openWorkspace === 'function') {
ui.openWorkspace(String(workspaceId))
return
}
} catch {
}
onFlash?.(t('z.openFailed'))
}
const openTerminal = async (workspace) => {
try {
panelStore.openTerminal({
hostId: host.id,
cwd: workspace?.remotePath || host.defaultPath || '~'
})
} catch (failure) {
onFlash?.(panelErrorOf(failure).message)
}
}
const openHomeTerminal = () => {
try {
panelStore.openTerminal({ hostId: host.id, cwd: '~' })
} catch (failure) {
onFlash?.(panelErrorOf(failure).message)
}
}
const openFiles = async (workspace) => {
try {
await panelStore.openFiles(workspace)
} catch (failure) {
onFlash?.(panelErrorOf(failure).message)
}
}
const handleAction = async (action) => {
if (!host) return
if (action === 'terminal') return openHomeTerminal()
if (action === 'edit') return onEdit?.(host)
if (action === 'diagnostics') return onDiagnostics?.(host)
if (action === 'delete') return onDelete?.(host)
if (action === 'set-default') return onSetDefault?.(host)
if (action === 'copy-id') {
const ok = await copyText(host.deviceId || host.id)
if (ok) onFlash?.(t('panel.copyDone'))
return undefined
}
if (action === 'connect' || action === 'disconnect') return onHostAction?.(host, action)
if (action === 'restart' || action === 'stop' || action === 'reinstall') return onConfirmAction?.(host, action)
return undefined
}
const backRow = h('div', { className: 'sshR-panel-backrow' },
h(Btn, {
kind: 'ghost',
size: 'sm',
icon: h(Icon, { name: 'chevronLeft', size: 14 }),
onClick: () => (onBack ? onBack() : panelStore.showList())
}, t('panel.detail.back'))
)
if (snapshot.data && !snapshotHost) {
return h('div', { ref: pageRef, tabIndex: -1, className: 'sshR-panel-page' },
backRow,
h(ScrollArea, { className: 'sshR-panel-detail-body' },
h(EmptyState, {
icon: h(Icon, { name: 'alert', size: 20 }),
title: t('panel.detail.notFound'),
hint: t('panel.detail.notFoundHint'),
action: h(Btn, { kind: 'primary', size: 'sm', onClick: () => (onBack ? onBack() : panelStore.showList()) }, t('panel.detail.back'))
})
)
)
}
if (!host) {
return h('div', { ref: pageRef, tabIndex: -1, className: 'sshR-panel-page' },
backRow,
h(ScrollArea, { className: 'sshR-panel-detail-body' },
h('div', { className: 'sshR-panel-loading', role: 'status', 'aria-busy': 'true' },
h(Spinner, { size: 16 }),
h('span', null, t('panel.loading'))
)
)
)
}
const anchor = (key, title, children) => h('div', {
key,
id: `sshR-panel-section-${key}`,
ref: anchorRef(key),
className: 'sshR-panel-anchor',
'data-section': key,
'data-target': target === key ? 'true' : undefined
},
title ? h('div', { className: 'sshR-panel-anchor-title' }, title) : null,
children
)
const missing = (key) => h('p', { className: 'sshR-panel-placeholder' },
h(Icon, { name: 'info', size: 14 }),
h('span', null, t('panel.section.unavailable', { name: t(`panel.section.${key}`) }))
)
const handleProjectAction = async (op, workspace, value) => {
if (!workspace) return undefined
if (op === 'pin') return panelStore.pinWorkspace(workspace.id, value)
if (op === 'hide' || op === 'reveal') {
const result = await panelStore.workspaceAction(op, workspace.id)
if (afterHideProject) afterHideProject()
return result
}
return undefined
}
return h('div', { ref: pageRef, tabIndex: -1, className: 'sshR-panel-page' },
backRow,
h(ScrollArea, { className: 'sshR-panel-detail-body' },
h(DeviceHeader, {
host,
workspaces,
expectedVersion: panelExpectedVersion(panelSettingsOf(snapshot)),
onAction: handleAction
}),
anchor('health', null, typeof HealthSection === 'function'
? h(HealthSection, { host })
: missing('health')),
anchor('projects', null, h(ProjectsSection, {
host,
workspaces,
onOpenWorkspace: openWorkspaceInDsh,
onOpenTerminal: (workspace) => void openTerminal(workspace),
onOpenTerminalHome: openHomeTerminal,
onOpenFiles: (workspace) => void openFiles(workspace),
onAction: handleProjectAction,
onRename: async (workspace, name) => {
if (!name) throw panelFailure(new Error(t('panel.projects.renameLabel')))
await panelStore.renameWorkspace(workspace.id, name)
},
onRemove: (workspace) => panelStore.workspaceAction('remove', workspace.id),
onFlash
})),
anchor('forwards', null, typeof ForwardsSection === 'function'
? h(ForwardsSection, { host })
: missing('forwards')),
anchor('service', null, h('div', { className: 'sshR-panel-anchor-stack' },
typeof ServiceSection === 'function'
? h(ServiceSection, {
host,
workspaces,
onChanged: () => { setLogsTick((value) => value + 1); void panelStore.refresh({ force: true }) }
})
: missing('service'),
h(DeviceLogs, { host, info, onFlash })
)),
anchor('routes', null, typeof RoutesSection === 'function'
? h(RoutesSection, {
host,
onChanged: () => { setLogsTick((value) => value + 1); void panelStore.refresh({ force: true }) }
})
: missing('routes')),
h('div', {
id: 'sshR-panel-section-danger',
ref: anchorRef('danger'),
className: 'sshR-panel-anchor',
'data-section': 'danger',
'data-target': target === 'danger' ? 'true' : undefined
},
h(DangerZone, {
host,
onRemoved: () => {
panelStore.showList()
}
})
)
)
)
}
function SettingsSection() {
return h('div', { className: 'sshR-panel-surface' },
h(PanelRoot, { surface: 'settings' })
)
}
let panelNavOpener = null
function navigatePanel(options = {}) {
const deviceId = options.deviceId === undefined || options.deviceId === null ? '' : String(options.deviceId)
const section = options.section === undefined || options.section === null ? '' : String(options.section)
if (deviceId) panelStore.navigate({ deviceId, section })
else if (section) panelStore.setSection(section)
else panelStore.showList()
}
function openPanel(options = {}) {
try {
if (typeof panelNavOpener === 'function') panelNavOpener()
else {
const runtime = typeof runtimeCtx === 'undefined' ? null : runtimeCtx
runtime?.get?.('layout')?.selectPanel?.('ssh-remote')
}
} catch {
}
navigatePanel(options)
}
function registerPanelOpener(opener) {
panelNavOpener = typeof opener === 'function' ? opener : null
return () => {
if (panelNavOpener === opener) panelNavOpener = null
}
}
Object.assign(DICT.zh, {
'diag.hostKey': '主机密钥指纹',
'z.hostKeyTrust': '信任新的主机密钥指纹',
'diag.copyFailed': '复制失败：请手动选中报告内容复制，或换一个允许剪贴板的环境。'
})
Object.assign(DICT.en, {
'diag.hostKey': 'Host key fingerprint',
'z.hostKeyTrust': 'Trust the new host key fingerprint',
'diag.copyFailed': 'Could not copy; select the report and copy it manually, or use an environment that allows clipboard access.'
})
const DIAG_STATE_LABEL = {
ok: 'diag.state.ok',
warn: 'diag.state.warn',
error: 'diag.state.error',
skip: 'diag.state.skip'
}
function checkText(row, field) {
if (isEnglishUi()) return row[`${field}En`] || row[field] || ''
return row[field] || row[`${field}En`] || ''
}
function CheckList({ checks, stateLabel = false, testid = null }) {
return h('ul', { className: 'rem-diag-checks', ...(testid ? { 'data-testid': testid } : {}) },
checks.map((check) => h('li', { key: check.id, className: `rem-diag-check is-${check.state}` },
h(Icon, {
name: check.state === 'ok' ? 'check' : check.state === 'warn' ? 'info' : check.state === 'skip' ? 'minus' : 'alert',
size: 14
}),
h('span', { className: 'rem-diag-check-main' },
h('span', { className: 'rem-diag-check-title' }, checkText(check, 'title') || check.id),
checkText(check, 'detail') ? h('span', { className: 'rem-diag-check-detail' }, checkText(check, 'detail')) : null,
checkText(check, 'hint') ? h('span', { className: 'rem-diag-check-hint' }, checkText(check, 'hint')) : null
),
stateLabel
? h('span', { className: 'rem-diag-check-state' }, t(DIAG_STATE_LABEL[check.state] || 'diag.state.skip'))
: null
))
)
}
function DiagnosticsDialog({ host, onClose }) {
const [state, setState] = useState({ phase: 'loading', data: null, error: '', errorStage: '', errorAction: '', retryable: true, copied: false, copyError: '' })
const load = async () => {
setState({ phase: 'loading', data: null, error: '', errorStage: '', errorAction: '', retryable: true, copied: false, copyError: '' })
try {
const data = await api('GET', `/ssh-remote/diagnostics?id=${encodeURIComponent(host.id)}`)
setState({ phase: 'ready', data: data.diagnostics, error: '', errorStage: '', errorAction: '', retryable: true, copied: false, copyError: '' })
} catch (error) {
setState({
phase: 'failed',
data: null,
error: errorMessage(error),
errorStage: errorStageOf(error),
errorAction: errorActionOf(error),
retryable: error?.retryable !== false,
copied: false,
copyError: ''
})
}
}
useEffect(() => { void load() }, [host.id])
const copy = async () => {
if (!state.data) return
const report = [state.data]
const text = JSON.stringify(report, null, 2)
let ok = false
try {
ok = typeof copyText === 'function' ? await copyText(text, { silent: true }) : false
} catch (error) {
ok = false
}
setState((old) => ({ ...old, copied: ok, copyError: ok ? '' : t('diag.copyFailed') }))
}
const body = (() => {
if (state.phase === 'loading') {
return h('div', { className: 'rem-diag-loading', role: 'status', 'aria-busy': 'true' },
h(Spinner, { size: 16 }),
h('span', null, t('diag.running'))
)
}
if (state.phase === 'failed') {
return h(ErrorRow, {
message: state.error || t('common.unknownError'),
detail: errorDetailOf({ stage: state.errorStage, action: state.errorAction }),
onRetry: state.retryable === false ? null : () => void load()
})
}
const data = state.data
const checks = data.preflight?.checks || []
const failed = checks.filter((row) => row.state === 'error')
const warned = checks.filter((row) => row.state === 'warn')
const target = data.workspace || null
return h(React.Fragment, null,
h('div', { className: `rem-diag-verdict is-${failed.length ? 'error' : warned.length ? 'warn' : 'ok'}` },
h(Icon, { name: failed.length ? 'alert' : warned.length ? 'info' : 'check', size: 15 }),
h('span', null, failed.length
? t('diag.verdictBlocked', { count: failed.length })
: warned.length
? t('diag.verdictWarn', { count: warned.length })
: t('diag.verdictOk'))
),
h('section', { className: 'rem-diag-section' },
h('h3', { className: 'rem-diag-title' }, t('diag.environment')),
h(CheckList, { checks, stateLabel: true })
),
h('section', { className: 'rem-diag-section' },
h('h3', { className: 'rem-diag-title' }, t('diag.runtime')),
h('dl', { className: 'rem-diag-grid' },
h('dt', null, t('diag.localTarget')),
h('dd', null, `${data.target?.version || '—'} · Node ≥ ${data.target?.nodeMinimum || '—'}`),
h('dt', null, t('diag.remoteTarget')),
h('dd', null, target ? target.remotePath : t('diag.noWorkspace')),
h('dt', null, t('diag.service')),
h('dd', null, data.status
? `${data.status.active ? t('diag.serviceActive') : t('diag.serviceStopped')}${data.status.httpStatus ? ` · HTTP ${data.status.httpStatus}` : ''}${data.status.pid ? ` · PID ${data.status.pid}` : ''}`
: '—'),
h('dt', null, t('diag.hostKey')),
h('dd', null, data.hostKey?.fingerprint || t('diag.hostKeyUnknown'))
)
),
data.logs?.length
? h('section', { className: 'rem-diag-section' },
h('h3', { className: 'rem-diag-title' }, t('diag.logs')),
h('pre', { className: 'rem-diag-log' }, data.logs.join('\n'))
)
: null
)
})()
return h(Modal, {
title: t('diag.title'),
wide: true,
onClose,
footer: h('div', { className: 'rem-diag-foot' },
h('span', { className: 'sshR-caption', role: 'status', 'aria-live': 'polite' }, state.copyError),
h('div', { className: 'rem-diag-foot-right' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-outline',
disabled: state.phase === 'loading',
onClick: () => void load()
}, h(Icon, { name: 'rotate', size: 14 }), t('diag.rerun')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-outline',
disabled: !state.data,
onClick: () => void copy()
}, h(Icon, { name: 'copy', size: 14 }), state.copied ? t('diag.copied') : t('diag.copy')),
h('button', { type: 'button', className: 'rem-btn rem-btn-default', onClick: onClose }, t('common.close'))
)
)
},
h('p', { className: 'rem-diag-lead' }, t('diag.lead', { device: host.name || host.host || host.id })),
body
)
}
let sshDialogSeq = 0
let sshDialogStack = []
let sshDialogToasts = []
let sshDialogListeners = new Set()
let sshDialogRootInstances = 0
let sshDialogFallbackRoot = null
let sshDialogFallbackTimer = 0
let sshDialogSnapshot = { stack: [], toasts: [] }
const SSH_DIALOG_FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
function sshDialogEmit() {
sshDialogSnapshot = { stack: sshDialogStack.slice(), toasts: sshDialogToasts.slice() }
for (const listener of [...sshDialogListeners]) {
try {
listener()
} catch (error) {
}
}
}
function useSshDialogSnapshot() {
const [snapshot, setSnapshot] = useState(sshDialogSnapshot)
useEffect(() => {
sshDialogSnapshot = { stack: sshDialogStack.slice(), toasts: sshDialogToasts.slice() }
setSnapshot(sshDialogSnapshot)
const listener = () => setSnapshot(sshDialogSnapshot)
sshDialogListeners.add(listener)
return () => {
sshDialogListeners.delete(listener)
}
}, [])
return snapshot
}
function pushSshDialog(options = {}) {
const render = typeof options.render === 'function' ? options.render : null
if (!render) return { id: '', result: Promise.resolve(null), close: () => {} }
sshDialogSeq += 1
const id = `ssh-dialog-${sshDialogSeq}`
let settle = null
const result = new Promise((resolve) => {
settle = resolve
})
const entry = {
id,
render,
props: options.props || null,
resolve: (value) => {
if (!settle) return
const done = settle
settle = null
done(value)
}
}
sshDialogStack.push(entry)
sshDialogEmit()
ensureSshDialogRoot()
return { id, result, close: (value) => closeSshDialog(id, value) }
}
function closeSshDialog(id, value) {
const index = sshDialogStack.findIndex((entry) => entry.id === id)
if (index < 0) return false
const [entry] = sshDialogStack.splice(index, 1)
sshDialogEmit()
try {
entry.resolve(value === undefined ? null : value)
} catch (error) {
}
return true
}
function sshDialogToast(text, options = {}) {
const message = String(text || '').trim()
if (!message) return ''
sshDialogSeq += 1
const id = `ssh-dialog-toast-${sshDialogSeq}`
sshDialogToasts.push({ id, text: message, tone: options.tone || 'success' })
if (sshDialogToasts.length > 3) sshDialogToasts.splice(0, sshDialogToasts.length - 3)
sshDialogEmit()
if (typeof setTimeout === 'function') {
const timeout = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 4000
setTimeout(() => {
const index = sshDialogToasts.findIndex((toast) => toast.id === id)
if (index < 0) return
sshDialogToasts.splice(index, 1)
sshDialogEmit()
}, timeout)
}
return id
}
function copyDialogText(value) {
const text = String(value || '')
if (!text) return
Promise.resolve()
.then(() => copyText(text, { silent: true }))
.then((ok) => {
if (!ok) sshDialogToast(t('z.copyFailed'), { tone: 'error' })
})
.catch(() => {
sshDialogToast(t('z.copyFailed'), { tone: 'error' })
})
}
function ensureSshDialogRoot() {
if (sshDialogRootInstances > 0 || sshDialogFallbackRoot || sshDialogFallbackTimer) return
if (typeof setTimeout !== 'function') return
sshDialogFallbackTimer = setTimeout(() => {
sshDialogFallbackTimer = 0
mountFallbackSshDialogRoot()
}, 250)
}
function mountFallbackSshDialogRoot() {
if (sshDialogFallbackRoot || sshDialogRootInstances > 0) return
if (typeof document === 'undefined') return
let client = null
try {
client = require('react-dom/client')
} catch (error) {
client = null
}
if (!client || typeof client.createRoot !== 'function') {
try {
console.warn('[dsh-ssh] dialog root is not registered and react-dom/client is unavailable; stacked dialogs cannot open')
} catch (ignored) {
}
return
}
try {
const host = document.createElement('div')
host.setAttribute('data-ssh-dialog-fallback', 'true')
document.body.appendChild(host)
const root = client.createRoot(host)
sshDialogFallbackRoot = { host, root }
root.render(h(DialogRoot, { fallback: true }))
try {
console.warn('[dsh-ssh] shell.overlay dialog root missing; mounted a local fallback')
} catch (ignored) {
}
} catch (error) {
sshDialogFallbackRoot = null
try {
console.warn('[dsh-ssh] fallback dialog root mount failed', error)
} catch (ignored) {
}
}
}
function sshDialogFocusables(root) {
if (!root) return []
const all = Array.from(root.querySelectorAll(SSH_DIALOG_FOCUSABLE))
return all.filter((node) => node === document.activeElement || node.offsetParent !== null)
}
function focusInsideSshDialog(root) {
if (!root) return
const marker = root.querySelector('[data-autofocus="true"]')
let target = null
if (marker) target = marker.matches(SSH_DIALOG_FOCUSABLE) ? marker : marker.querySelector(SSH_DIALOG_FOCUSABLE)
if (!target) target = root.querySelector(SSH_DIALOG_FOCUSABLE)
if (target && typeof target.focus === 'function') target.focus()
}
let sshA11ySeq = 0
const sshModalStack = []
let sshModalLocks = 0
let sshModalBodyOverflow = ''
function sshA11yId(prefix) {
sshA11ySeq += 1
return `${prefix || 'sshR-dialog'}-${sshA11ySeq}`
}
function sshModalTabTarget(focusables, active, shiftKey) {
const list = Array.isArray(focusables) ? focusables.filter(Boolean) : []
if (!list.length) return null
const index = list.indexOf(active)
if (index < 0) return shiftKey ? list[list.length - 1] : list[0]
const step = shiftKey ? -1 : 1
return list[(index + step + list.length) % list.length]
}
function sshModalInitialTarget(root) {
if (!root) return null
const marker = typeof root.querySelector === 'function' ? root.querySelector('[data-autofocus="true"]') : null
if (marker) {
const marked = typeof marker.matches === 'function' && marker.matches(SSH_DIALOG_FOCUSABLE)
? marker
: (typeof marker.querySelector === 'function' ? marker.querySelector(SSH_DIALOG_FOCUSABLE) : null)
if (marked) return marked
}
const focusables = typeof root.querySelectorAll === 'function'
? Array.from(root.querySelectorAll(SSH_DIALOG_FOCUSABLE))
: []
return focusables[0] || root
}
function sshModalScrollLock(lock) {
if (typeof document === 'undefined' || !document.body) return
const body = document.body
if (lock) {
sshModalLocks += 1
if (sshModalLocks === 1) {
sshModalBodyOverflow = body.style.overflow || ''
body.style.overflow = 'hidden'
}
return
}
if (sshModalLocks === 0) return
sshModalLocks -= 1
if (sshModalLocks === 0) body.style.overflow = sshModalBodyOverflow
}
function sshModalIsTop(node) {
return sshModalStack.length > 0 && sshModalStack[sshModalStack.length - 1].node === node
}
function useSshModalA11y(active = true, options = {}) {
const ref = useRef(null)
const restoreFocus = options.restoreFocus !== false
const restoreRef = useRef(null)
const wasActiveRef = useRef(false)
if (active && !wasActiveRef.current) {
restoreRef.current = typeof document === 'undefined' ? null : document.activeElement
}
wasActiveRef.current = active
useEffect(() => {
if (!active || typeof document === 'undefined') return undefined
const node = ref.current
if (!node) return undefined
const entry = { node }
sshModalStack.push(entry)
sshModalScrollLock(true)
const focusTimer = setTimeout(() => {
if (sshDialogStack.length > 0 || !sshModalIsTop(node)) return
if (node.contains(document.activeElement)) return
const target = sshModalInitialTarget(node)
if (target && typeof target.focus === 'function') {
try {
target.focus({ preventScroll: true })
} catch (error) {
try { target.focus() } catch (ignored) {   }
}
}
}, 0)
const onKeyDown = (event) => {
if (!event || event.key !== 'Tab') return
if (sshDialogStack.length > 0 || !sshModalIsTop(node)) return
const active = typeof document !== 'undefined' ? document.activeElement : null
if (active && !node.contains(active)) {
const owner = typeof active.closest === 'function'
? active.closest('[role="dialog"],[aria-modal="true"],.rem-primitive-modal')
: null
if (owner && owner !== node) return
}
const target = sshModalTabTarget(sshDialogFocusables(node), active, event.shiftKey)
event.preventDefault()
if (target && typeof target.focus === 'function') {
try { target.focus() } catch (error) {   }
}
}
document.addEventListener('keydown', onKeyDown, true)
return () => {
if (focusTimer) clearTimeout(focusTimer)
document.removeEventListener('keydown', onKeyDown, true)
const index = sshModalStack.indexOf(entry)
if (index >= 0) sshModalStack.splice(index, 1)
sshModalScrollLock(false)
const previous = restoreRef.current
restoreRef.current = null
if (!restoreFocus) return
if (previous && previous.isConnected !== false && typeof previous.focus === 'function') {
try { previous.focus() } catch (error) {   }
}
}
}, [active, restoreFocus])
return ref
}
function DialogRoot(props) {
const snapshot = useSshDialogSnapshot()
const fallbackMode = Boolean(props && props.fallback)
useEffect(() => {
sshDialogRootInstances += 1
if (sshDialogFallbackTimer) {
clearTimeout(sshDialogFallbackTimer)
sshDialogFallbackTimer = 0
}
if (!fallbackMode && sshDialogFallbackRoot) {
const fallback = sshDialogFallbackRoot
sshDialogFallbackRoot = null
try {
fallback.root.unmount()
} catch (error) {
}
try {
if (fallback.host && fallback.host.parentNode) fallback.host.parentNode.removeChild(fallback.host)
} catch (error) {
}
}
return () => {
sshDialogRootInstances = Math.max(0, sshDialogRootInstances - 1)
}
}, [])
const stack = snapshot.stack
const toasts = snapshot.toasts
if (stack.length === 0 && toasts.length === 0) return null
return h(React.Fragment, null,
stack.map((entry, index) => {
const Child = entry.render
return h(Child, {
key: entry.id,
...(entry.props || {}),
dialogId: entry.id,
isTop: index === stack.length - 1
})
}),
h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' },
toasts.length > 0 ? toasts[toasts.length - 1].text : ''),
toasts.length > 0 ? h('div', {
className: 'sshR-dialog-toast-host',
'aria-hidden': 'true'
}, toasts.map((toast) => h('div', {
key: toast.id,
className: 'sshR-dialog-toast',
'data-tone': toast.tone
},
h('span', { className: 'sshR-dialog-toast-icon' },
h(Icon, { name: toast.tone === 'warn' || toast.tone === 'error' ? 'alert' : 'check', size: 14 })),
h('span', { className: 'sshR-dialog-toast-text' }, toast.text)
))) : null
)
}
function SshDialogShell(props) {
const cardRef = useRef(null)
const escRef = useRef(null)
const busyRef = useRef(false)
const titleIdRef = useRef('')
const descIdRef = useRef('')
const [narrow, setNarrow] = useState(false)
const width = Number(props.width) > 0 ? Number(props.width) : 720
const height = Number(props.height) > 0 ? Number(props.height) : 0
if (!titleIdRef.current) titleIdRef.current = sshA11yId('sshR-dialog-title')
if (!descIdRef.current) descIdRef.current = sshA11yId('sshR-dialog-desc')
const titleId = titleIdRef.current
const descId = descIdRef.current
const restoreRef = useRef(null)
const openedRef = useRef(false)
if (!openedRef.current) {
restoreRef.current = typeof document === 'undefined' ? null : document.activeElement
openedRef.current = true
}
useEffect(() => {
escRef.current = typeof props.onEsc === 'function' ? props.onEsc : props.onClose
}, [props.onEsc, props.onClose])
useEffect(() => {
busyRef.current = Boolean(props.busy)
}, [props.busy])
useEffect(() => {
const node = cardRef.current
if (!node || typeof ResizeObserver !== 'function') return undefined
const observer = new ResizeObserver((entries) => {
const entry = entries && entries[0]
const nextWidth = entry && entry.contentRect ? entry.contentRect.width : 0
setNarrow(nextWidth > 0 && nextWidth < 760)
})
observer.observe(node)
return () => observer.disconnect()
}, [])
useEffect(() => {
sshModalScrollLock(true)
return () => sshModalScrollLock(false)
}, [])
useEffect(() => {
focusInsideSshDialog(cardRef.current)
return () => {
const previous = restoreRef.current
restoreRef.current = null
if (previous && previous.isConnected !== false && typeof previous.focus === 'function') {
try {
previous.focus()
} catch (error) {
}
}
}
}, [])
useEffect(() => {
if (!props.isTop) return undefined
const onKeyDown = (event) => {
if (event.key === 'Escape') {
event.preventDefault()
event.stopPropagation()
if (busyRef.current) return
const handler = escRef.current
if (typeof handler === 'function') handler()
return
}
if (event.key !== 'Tab') return
const node = cardRef.current
if (!node) return
const target = sshModalTabTarget(sshDialogFocusables(node), document.activeElement, event.shiftKey)
event.preventDefault()
if (target && typeof target.focus === 'function') target.focus()
}
window.addEventListener('keydown', onKeyDown, true)
const card = cardRef.current
if (card && !card.contains(document.activeElement)) focusInsideSshDialog(card)
return () => window.removeEventListener('keydown', onKeyDown, true)
}, [props.isTop])
const onOverlayMouseDown = (event) => {
if (event.button !== undefined && event.button !== 0) return
if (event.target !== event.currentTarget) return
if (!props.isTop || busyRef.current) return
if (typeof props.onClose === 'function') props.onClose()
}
const cardStyle = { width: `min(${width}px, 92vw, calc(100vw - 32px))` }
if (height) cardStyle.height = `min(${height}px, 84vh)`
return h('div', { className: 'sshR-dialog-overlay', onMouseDown: onOverlayMouseDown },
h('div', {
ref: cardRef,
className: joinClasses(['sshR-dialog-card', props.className]),
role: 'dialog',
'aria-modal': 'true',
'aria-labelledby': titleId,
'aria-describedby': props.subtitle ? descId : undefined,
'aria-busy': props.busy ? 'true' : undefined,
tabIndex: -1,
'data-narrow': narrow ? 'true' : 'false',
'data-busy': props.busy ? 'true' : 'false',
style: cardStyle
},
h('div', { className: 'sshR-dialog-head' },
h('div', { className: 'sshR-dialog-head-main' },
h('h2', { className: 'sshR-dialog-title', id: titleId }, props.title),
props.subtitle ? h('p', { className: 'sshR-dialog-subtitle', id: descId }, props.subtitle) : null
),
h('div', { className: 'sshR-dialog-head-actions' },
props.actions || null,
h(IconBtn, {
name: 'x',
title: t('common.close'),
disabled: Boolean(props.busy),
onClick: () => props.onClose()
})
)
),
h('div', { className: 'sshR-dialog-body' }, props.children),
props.footer ? h('div', { className: 'sshR-dialog-foot' }, props.footer) : null
)
)
}
function SshConfirmDialog(props) {
const [busy, setBusy] = useState(false)
const [failure, setFailure] = useState(null)
const cancel = () => {
if (busy) return
if (typeof props.onCancel === 'function') props.onCancel()
closeSshDialog(props.dialogId, false)
}
const confirm = async () => {
if (busy) return
setBusy(true)
setFailure(null)
try {
const outcome = typeof props.onConfirm === 'function' ? await props.onConfirm() : { ok: true }
if (outcome && outcome.ok === false) {
setBusy(false)
setFailure(outcome)
return
}
closeSshDialog(props.dialogId, true)
} catch (error) {
setBusy(false)
setFailure({ ok: false, message: errorMessage(error), code: error && error.code ? error.code : '' })
}
}
return h(SshDialogShell, {
title: props.title,
width: 420,
isTop: props.isTop,
busy,
onClose: cancel,
onEsc: cancel,
footer: h('div', { className: 'sshR-dialog-foot-actions' },
h('span', { className: 'sshR-dialog-focuswrap', 'data-autofocus': 'true' },
h(Btn, { kind: 'outline', disabled: busy, onClick: cancel }, props.cancelLabel || t('common.cancel'))),
h(Btn, {
kind: props.danger ? 'danger' : 'default',
loading: busy,
onClick: () => void confirm()
}, props.confirmLabel || t('common.ok'))
)
},
h('div', { className: 'sshR-dialog-confirm' },
props.body,
failure ? h(ErrorRow, { message: failure.message, code: failure.code || undefined }) : null
))
}
const SSH_IMPORT_STATUS = {
importable: { labelKey: 'import.status.importable', tone: 'success' },
imported: { labelKey: 'import.status.imported', tone: 'neutral' },
'address-changed': { labelKey: 'import.status.address-changed', tone: 'warn' },
duplicate: { labelKey: 'import.status.duplicate', tone: 'warn' },
unsupported: { labelKey: 'import.status.unsupported', tone: 'error' }
}
function sshImportStatus(row) {
return SSH_IMPORT_STATUS[row && row.status] || SSH_IMPORT_STATUS.importable
}
function sshImportSelectable(row, mode) {
if (!row || row.supported === false) return false
if (row.status === 'importable' || row.status === 'duplicate') return true
if (row.status === 'address-changed') return mode === 'sync'
return false
}
function sshImportAction(row, mode) {
if (!row || !sshImportSelectable(row, mode)) return { labelKey: 'import.action.skip', tone: 'neutral' }
if (row.status === 'address-changed') return { labelKey: 'import.action.update', tone: 'warn' }
return { labelKey: 'import.action.add', tone: 'brand' }
}
function sshImportSkipReason(reason) {
const value = String(reason || '')
if (value === 'unchanged') return t('import.reason.unchanged')
if (value === 'imported') return t('import.status.imported')
if (value === 'unsupported') return t('import.status.unsupported')
if (value === 'address-changed') return t('import.status.address-changed')
if (value === 'duplicate') return t('import.status.duplicate')
return value
}
function refreshAfterSshConfigImport() {
try {
if (typeof panelStore !== 'undefined' && panelStore && typeof panelStore.refresh === 'function') {
const refreshing = panelStore.refresh({ force: true })
if (refreshing && typeof refreshing.catch === 'function') refreshing.catch(() => {})
}
} catch (error) {
}
try {
if (typeof loadRowMeta === 'function') void Promise.resolve(loadRowMeta(true)).catch(() => {})
} catch (error) {
}
try {
if (typeof scheduleRowDecorate === 'function') scheduleRowDecorate(true)
} catch (error) {
}
}
function ImportDialog(props) {
const [tab, setTab] = useState(props.mode === 'sync' ? 'sync' : 'add')
const [loading, setLoading] = useState(true)
const [loadError, setLoadError] = useState(null)
const [aliases, setAliases] = useState([])
const [files, setFiles] = useState([])
const [parseErrors, setParseErrors] = useState([])
const [query, setQuery] = useState('')
const [selected, setSelected] = useState(() => new Set())
const [activeAlias, setActiveAlias] = useState('')
const [showParseErrors, setShowParseErrors] = useState(false)
const [applying, setApplying] = useState(false)
const [applyError, setApplyError] = useState(null)
const [result, setResult] = useState(null)
const listRef = useRef(null)
const load = useCallback(async () => {
setLoading(true)
setLoadError(null)
setResult(null)
setApplyError(null)
setSelected(new Set())
try {
const data = await api('GET', '/ssh-remote/ssh-config')
const rows = Array.isArray(data && data.aliases) ? data.aliases : []
setAliases(rows)
setFiles(Array.isArray(data && data.files) ? data.files.filter(Boolean) : [])
setParseErrors(Array.isArray(data && data.errors) ? data.errors : [])
setActiveAlias((old) => (rows.some((row) => row.alias === old) ? old : (rows[0] ? rows[0].alias : '')))
} catch (error) {
setAliases([])
setFiles([])
setParseErrors([])
const message = errorMessage(error)
const readLike = /EACCES|EPERM|ENOENT|EISDIR|ENOTDIR|读取|读不到|无法打开|权限/u.test(message)
setLoadError({
parse: Boolean(error && error.code === 'config-parse-failed') && !readLike,
message,
hint: error && error.hint ? error.hint : '',
code: error && error.code ? error.code : ''
})
} finally {
setLoading(false)
}
}, [])
useEffect(() => {
void load()
}, [load])
const visibleRows = useMemo(() => {
const needle = query.trim().toLowerCase()
if (!needle) return aliases
return aliases.filter((row) => [row.alias, row.host, row.user]
.filter(Boolean)
.join(' ')
.toLowerCase()
.includes(needle))
}, [aliases, query])
const visibleAliasKey = visibleRows.map((row) => row.alias).join('\u0000')
useEffect(() => {
if (visibleRows.length === 0) {
if (activeAlias) setActiveAlias('')
return
}
if (visibleRows.some((row) => row.alias === activeAlias)) return
setActiveAlias(visibleRows[0].alias)
}, [visibleAliasKey, activeAlias])
const activeRow = aliases.find((row) => row.alias === activeAlias) || null
const selectedCount = selected.size
const selectableVisible = visibleRows.filter((row) => sshImportSelectable(row, tab))
const canApply = !loading && !applying && !loadError && !result && selectedCount > 0
const toggleSelected = (row) => {
if (!row || !sshImportSelectable(row, tab)) return
setSelected((old) => {
const next = new Set(old)
if (next.has(row.alias)) next.delete(row.alias)
else next.add(row.alias)
return next
})
}
const selectAll = () => {
setSelected((old) => {
const next = new Set(old)
for (const row of visibleRows) {
if (sshImportSelectable(row, tab)) next.add(row.alias)
}
return next
})
}
const clearSelection = () => setSelected(new Set())
const changeTab = (next) => {
if (next !== 'add' && next !== 'sync') return
setTab(next)
setSelected(new Set())
setResult(null)
setApplyError(null)
}
const scrollRowIntoView = (index) => {
setTimeout(() => {
const node = document.getElementById(`sshR-import-opt-${index}`)
if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' })
}, 0)
}
const focusRowAt = (index) => {
if (visibleRows.length === 0) return
const next = Math.min(Math.max(index, 0), visibleRows.length - 1)
setActiveAlias(visibleRows[next].alias)
scrollRowIntoView(next)
}
const onListKeyDown = (event) => {
if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
event.preventDefault()
const activeIndex = visibleRows.findIndex((row) => row.alias === activeAlias)
const delta = event.key === 'ArrowDown' ? 1 : -1
const base = activeIndex < 0 ? (delta > 0 ? -1 : visibleRows.length) : activeIndex
focusRowAt(base + delta)
return
}
if (event.key === 'Home' || event.key === 'End') {
event.preventDefault()
focusRowAt(event.key === 'Home' ? 0 : visibleRows.length - 1)
return
}
if (event.key === ' ' || event.key === 'Spacebar') {
event.preventDefault()
toggleSelected(activeRow)
return
}
if (event.key === 'Enter') {
event.preventDefault()
if (canApply) void applySelected()
}
}
const onSearchKeyDown = (event) => {
if (event.key === 'ArrowDown') {
event.preventDefault()
if (visibleRows.length === 0) return
const activeIndex = visibleRows.findIndex((row) => row.alias === activeAlias)
focusRowAt(activeIndex < 0 ? 0 : activeIndex)
if (listRef.current && typeof listRef.current.focus === 'function') {
listRef.current.focus({ preventScroll: true })
}
return
}
if (event.key === 'Enter' && canApply) {
event.preventDefault()
void applySelected()
}
}
const applyNames = async (names) => {
const list = (Array.isArray(names) ? names : []).filter(Boolean)
if (applying || list.length === 0) return
setApplying(true)
setApplyError(null)
let payload = null
try {
const data = await api('POST', '/ssh-remote/ssh-config/apply', { mode: tab, aliases: list })
payload = {
added: Array.isArray(data && data.added) ? data.added : [],
updated: Array.isArray(data && data.updated) ? data.updated : [],
skipped: Array.isArray(data && data.skipped) ? data.skipped : [],
errors: Array.isArray(data && data.errors) ? data.errors : []
}
} catch (error) {
setApplying(false)
setApplyError({
message: errorMessage(error),
hint: error && error.hint ? error.hint : '',
code: error && error.code ? error.code : ''
})
return
}
setApplying(false)
refreshAfterSshConfigImport()
if (payload.errors.length > 0) {
setResult(payload)
return
}
const summary = {
added: payload.added.length,
updated: payload.updated.length,
skipped: payload.skipped.length
}
sshDialogToast(t(tab === 'sync' ? 'import.toast.synced' : 'import.toast.done', summary))
closeSshDialog(props.dialogId, { mode: tab, result: payload })
}
const applySelected = async () => {
if (!canApply) return
await applyNames(Array.from(selected))
}
const closeDialog = () => closeSshDialog(props.dialogId, null)
const closeWithResult = () => closeSshDialog(props.dialogId, { mode: tab, result })
const statusTag = (row) => {
const meta = sshImportStatus(row)
return h(Tag, { tone: meta.tone }, t(meta.labelKey))
}
const parseErrorNode = parseErrors.length > 0
? h('div', { className: 'sshR-import-errors' },
h('button', {
type: 'button',
className: 'sshR-import-errors-head',
'aria-expanded': showParseErrors ? 'true' : 'false',
onClick: () => setShowParseErrors((old) => !old)
},
h(Icon, { name: showParseErrors ? 'chevronDown' : 'chevronRight', size: 12 }),
h('span', null, t('import.errors.head', { count: parseErrors.length }))
),
showParseErrors ? h('ul', { className: 'sshR-import-errors-list' },
parseErrors.slice(0, 3).map((item, index) => h('li', {
className: 'sshR-import-error-item',
key: `parse-error-${index}`
}, `${item && item.file ? item.file : ''}${item && item.line ? `:${item.line}` : ''} ${item && item.message ? item.message : ''}`.trim())),
parseErrors.length > 3 ? h('li', { className: 'sshR-import-error-item' },
t('import.errors.more', { count: parseErrors.length - 3 })) : null
) : null
)
: null
const detailRow = (labelKey, value, mono) => h('div', { className: 'sshR-import-detail-row' },
h('span', { className: 'sshR-import-detail-key' }, t(labelKey)),
h('span', { className: 'sshR-import-detail-value', 'data-mono': mono ? 'true' : 'false' }, value || t('common.none'))
)
const detailNode = activeRow
? h(React.Fragment, null,
h('div', { className: 'sshR-import-detail-head' },
h('span', { className: 'sshR-import-detail-name' }, activeRow.alias),
statusTag(activeRow)
),
h('div', { className: 'sshR-import-detail-grid' },
detailRow('import.detail.address', `${activeRow.user ? `${activeRow.user}@` : ''}${activeRow.host || activeRow.alias}:${activeRow.port || 22}`, true),
detailRow('import.detail.user', activeRow.user || '', true),
detailRow('import.detail.identity', activeRow.identityFile || t('import.detail.identityMissing'), true),
detailRow('import.detail.source', `${activeRow.sourceFile || ''}${activeRow.sourceLine ? `:${activeRow.sourceLine}` : ''}`, true)
),
h('div', { className: 'sshR-import-detail-row' },
h('span', { className: 'sshR-import-detail-key' }, t('import.detail.status')),
h('span', { className: 'sshR-import-detail-value' },
sshImportSkipReason(activeRow.reason) || t('import.status.importable'))
),
h('div', { className: 'sshR-import-detail-action' },
h('span', { className: 'sshR-import-detail-key' }, t('import.detail.action')),
h(Tag, { tone: sshImportAction(activeRow, tab).tone }, t(sshImportAction(activeRow, tab).labelKey))
),
activeRow.status === 'address-changed' && tab === 'add'
? h('p', { className: 'sshR-dialog-confirm-note' }, t('import.detail.addressChangedSyncOnly'))
: null
)
: h(EmptyState, {
title: t('import.detail.placeholder'),
icon: h(Icon, { name: 'server', size: 18 })
})
const rowNodes = visibleRows.map((row, index) => {
const selectable = sshImportSelectable(row, tab)
const disabled = !selectable
const disabledReason = disabled
? (row.reason || (row.status === 'address-changed'
? t('import.detail.addressChangedSyncOnly')
: (row.status === 'imported' ? t('import.row.alreadyImported') : t('import.row.disabled'))))
: ''
return h('div', {
id: `sshR-import-opt-${index}`,
key: row.alias,
className: 'sshR-import-row',
role: 'option',
'aria-selected': selected.has(row.alias) ? 'true' : 'false',
'aria-disabled': disabled ? 'true' : undefined,
'data-active': row.alias === activeAlias ? 'true' : 'false',
'data-selected': selected.has(row.alias) ? 'true' : 'false',
'data-disabled': disabled ? 'true' : 'false',
'aria-describedby': disabled ? `sshR-import-opt-${index}-reason` : undefined,
onClick: (event) => {
setActiveAlias(row.alias)
const target = event && event.target
if (target && typeof target.closest === 'function' && target.closest('.sshR-import-check')) return
if (listRef.current && typeof listRef.current.focus === 'function') {
listRef.current.focus({ preventScroll: true })
}
},
onDoubleClick: (event) => {
const target = event && event.target
if (target && typeof target.closest === 'function' && target.closest('.sshR-import-check')) return
if (selectable) toggleSelected(row)
}
},
h('span', { className: 'sshR-import-check' },
h(Check, {
checked: selected.has(row.alias),
disabled,
onChange: () => toggleSelected(row)
})
),
h('span', { className: 'sshR-import-row-main' },
h('span', { className: 'sshR-import-row-title' }, row.alias),
h('span', { className: 'sshR-import-row-sub' },
`${row.user ? `${row.user}@` : ''}${row.host || row.alias}:${row.port || 22}`)
),
h('span', { className: 'sshR-import-row-tags' }, statusTag(row)),
disabled
? h('span', { id: `sshR-import-opt-${index}-reason`, className: 'sshR-sr-only' }, disabledReason)
: null
)
})
const activeVisibleIndex = visibleRows.findIndex((row) => row.alias === activeAlias)
const listNode = h('div', {
ref: listRef,
className: 'sshR-import-listwrap',
role: 'listbox',
'aria-label': t('import.listLabel'),
'aria-multiselectable': 'true',
'aria-activedescendant': activeVisibleIndex >= 0
? `sshR-import-opt-${activeVisibleIndex}`
: undefined,
tabIndex: 0,
onKeyDown: onListKeyDown
},
visibleRows.length > 0
? h(ScrollArea, { className: 'sshR-import-list' }, rowNodes)
: h(EmptyState, {
title: t('import.empty.search.title'),
hint: t('import.empty.search.hint'),
action: h(Btn, { kind: 'outline', size: 'sm', onClick: () => setQuery('') }, t('import.empty.search.clear'))
})
)
const noSelectableInMode = aliases.length > 0 && !aliases.some((row) => sshImportSelectable(row, tab))
const normalNode = h(React.Fragment, null,
h(SegmentedTabs, {
label: t('import.tabsLabel'),
value: tab,
onChange: changeTab,
items: [
{ value: 'add', label: t('import.tab.add') },
{ value: 'sync', label: t('import.tab.sync') }
],
className: 'sshR-import-tabs'
}),
h('div', { className: 'sshR-import' },
h('div', { className: 'sshR-import-toolbar' },
h('span', { className: 'sshR-import-searchwrap', 'data-autofocus': 'true' },
h(Input, {
value: query,
onChange: setQuery,
placeholder: t('import.search'),
'aria-label': t('import.search'),
onKeyDown: onSearchKeyDown,
autoFocus: true,
className: 'sshR-import-search'
})
),
h('span', { className: 'sshR-import-tools' },
h(Btn, { kind: 'ghost', size: 'sm', disabled: selectableVisible.length === 0, onClick: selectAll }, t('import.selectAll')),
h(Btn, { kind: 'ghost', size: 'sm', disabled: selectedCount === 0, onClick: clearSelection }, t('import.clear'))
)
),
noSelectableInMode
? h('p', { className: 'sshR-import-modehint' }, t(tab === 'add' ? 'import.modehint.add' : 'import.modehint.sync'))
: null,
h('div', { className: 'sshR-import-main' },
h('div', { className: 'sshR-import-listcol' },
listNode,
files.length > 0
? h('p', { className: 'sshR-import-files', title: files.join('\n') },
t('import.files', { files: files.join(' · ') }))
: null
),
h('div', { className: 'sshR-import-detail' },
detailNode,
parseErrorNode
)
)
)
)
const loadingNode = h('div', { className: 'sshR-dialog-state' },
h(Spinner, { size: 16 }),
h('span', { className: 'sshR-dialog-state-text' }, t('import.loading')),
h('div', { className: 'sshR-import-skeleton' },
[0, 1, 2].map((index) => h('div', { className: 'sshR-import-skeleton-row', key: `skel-${index}` },
h('span', { className: 'sshR-import-skeleton-check' }),
h('span', { className: 'sshR-import-skeleton-bar' })
))
)
)
const errorNode = h('div', { className: 'sshR-dialog-state' },
h(ErrorRow, {
message: loadError && loadError.parse ? t('import.error.parse') : t('import.error.read'),
detail: loadError
? [loadError.message, loadError.hint ? t('import.error.hint', { hint: loadError.hint }) : '']
.filter(Boolean)
.join(' — ')
: undefined,
code: loadError && loadError.code ? loadError.code : undefined
}),
h('div', { className: 'sshR-dialog-state-actions' },
h(Btn, { kind: 'default', onClick: () => void load() }, t('common.retry')),
h(Btn, { kind: 'outline', onClick: closeDialog }, t('import.cancel'))
)
)
const emptyNode = h('div', { className: 'sshR-dialog-state' },
h(EmptyState, {
icon: h(Icon, { name: 'server', size: 20 }),
title: files.length === 0 && aliases.length === 0
? t('import.empty.noConfig.title')
: t('import.empty.none.title'),
hint: files.length === 0 && aliases.length === 0
? t('import.empty.noConfig.hint')
: t('import.empty.none.hint'),
action: h(React.Fragment, null,
h(Btn, { kind: 'default', onClick: () => void load() }, t('import.reload')),
h(Btn, { kind: 'outline', onClick: closeDialog }, t('import.cancel'))
)
})
)
const resultGroup = (labelKey, rows, kind) => h('section', { className: 'sshR-import-result-group', key: kind },
h('h3', { className: 'sshR-import-result-head' }, `${t(labelKey)} (${rows.length})`),
rows.length > 0
? h('ul', { className: 'sshR-import-result-list' },
rows.map((row, index) => h('li', {
className: 'sshR-import-result-row',
key: `${kind}-${row && row.alias ? row.alias : index}`
},
h('span', { className: 'sshR-import-result-alias' }, row && row.alias ? row.alias : ''),
row && row.reason ? h('span', { className: 'sshR-import-result-reason' }, sshImportSkipReason(row.reason)) : null
)))
: h('p', { className: 'sshR-import-result-empty' }, t('import.result.none'))
)
const resultNode = result
? h('div', { className: 'sshR-import-result' },
h('p', { className: 'sshR-import-result-summary' }, t('import.result.summary', {
added: result.added.length,
updated: result.updated.length,
skipped: result.skipped.length,
errors: result.errors.length
})),
resultGroup('import.result.added', result.added, 'added'),
resultGroup('import.result.updated', result.updated, 'updated'),
resultGroup('import.result.skipped', result.skipped, 'skipped'),
resultGroup('import.result.errors', result.errors, 'errors')
)
: null
let bodyNode = normalNode
if (result) bodyNode = resultNode
else if (loading) bodyNode = loadingNode
else if (loadError) bodyNode = errorNode
else if (aliases.length === 0) bodyNode = emptyNode
const footer = result
? h(React.Fragment, null,
h('div', { className: 'sshR-dialog-foot-left' },
h('span', { className: 'sshR-dialog-count' }, t('import.result.summary', {
added: result.added.length,
updated: result.updated.length,
skipped: result.skipped.length,
errors: result.errors.length
}))
),
h('div', { className: 'sshR-dialog-foot-actions' },
result.errors.length > 0
? h(Btn, {
kind: 'outline',
disabled: applying,
onClick: () => void applyNames(result.errors.map((row) => row.alias).filter(Boolean))
}, t('import.result.retryFailed'))
: null,
h(Btn, { kind: 'default', onClick: closeWithResult }, t('import.result.close'))
)
)
: h(React.Fragment, null,
h('div', { className: 'sshR-dialog-foot-left' },
h('span', { className: 'sshR-dialog-count' }, t('import.selected', { count: selectedCount })),
applying
? h('span', { className: 'sshR-dialog-busy' }, h(Spinner, { size: 12 }), t('import.applying'))
: h('span', { className: 'sshR-dialog-hint' }, t('import.shortcut.hint'))
),
h('div', { className: 'sshR-dialog-foot-actions' },
h(Btn, { kind: 'outline', disabled: applying, onClick: closeDialog }, t('import.cancel')),
h(Btn, {
kind: 'default',
loading: applying,
disabled: !canApply,
onClick: () => void applySelected()
}, t(tab === 'sync' ? 'import.apply.sync' : 'import.apply.add', { count: selectedCount }))
)
)
return h(SshDialogShell, {
title: t(tab === 'sync' ? 'import.title.sync' : 'import.title.add'),
subtitle: t('import.subtitle'),
width: 920,
height: 640,
isTop: props.isTop,
busy: applying,
onClose: result ? closeWithResult : closeDialog,
onEsc: result ? closeWithResult : closeDialog,
actions: loading || result
? null
: h(Btn, {
kind: 'outline',
size: 'sm',
icon: h(Icon, { name: 'rotate', size: 14 }),
disabled: applying,
onClick: () => void load()
}, t('import.reload')),
footer
},
h('div', { className: 'sshR-import-stack' },
applyError
? h(ErrorRow, {
message: applyError.message,
detail: applyError.hint || undefined,
code: applyError.code || undefined,
onDismiss: () => setApplyError(null)
})
: null,
bodyNode
))
}
function openImportDialog(options = {}) {
const mode = options.mode === 'sync' ? 'sync' : 'add'
return pushSshDialog({ render: ImportDialog, props: { mode } }).result
}
Object.assign(DICT.zh, {
'import.title.add': '导入 SSH config',
'import.title.sync': '从 SSH config 同步',
'import.subtitle': '只更新地址、端口、用户名和私钥路径，不覆盖名称与密码。',
'import.tabsLabel': '导入方式',
'import.tab.add': '添加设备',
'import.tab.sync': '同步已有设备',
'import.reload': '重新读取',
'import.search': '搜索别名或地址',
'import.listLabel': 'SSH config 别名',
'import.selectAll': '全选',
'import.clear': '清空',
'import.selected': '已选 {count} 个',
'import.shortcut.hint': '空格 选择 · Enter 导入 · Esc 关闭',
'import.apply.add': '导入选中（{count}）',
'import.apply.sync': '同步选中（{count}）',
'import.cancel': '取消',
'import.loading': '正在读取 SSH config…',
'import.applying': '正在写入…',
'import.error.read': '读取 SSH config 失败',
'import.error.parse': 'SSH config 解析失败',
'import.error.hint': '下一步：{hint}',
'import.empty.noConfig.title': '没有找到 ~/.ssh/config',
'import.empty.noConfig.hint': '在当前机器创建 ~/.ssh/config 后重新读取。',
'import.empty.none.title': '没有可用的别名',
'import.empty.none.hint': 'config 里还没有可导入的 Host 条目。',
'import.empty.search.title': '没有匹配的别名',
'import.empty.search.hint': '换个关键字，或清空搜索再看全部别名。',
'import.empty.search.clear': '清空搜索',
'import.modehint.add': '没有可添加的别名；地址变化请切到「同步已有设备」。',
'import.modehint.sync': '没有可同步的变更；新别名请切到「添加设备」。',
'import.status.importable': '可导入',
'import.status.imported': '已导入',
'import.status.address-changed': '地址已变化',
'import.status.duplicate': '可能重复',
'import.status.unsupported': '不支持跳板机',
'import.action.add': '新建',
'import.action.update': '更新地址',
'import.action.skip': '跳过',
'import.detail.address': '地址',
'import.detail.user': '用户',
'import.detail.identity': '私钥路径',
'import.detail.identityMissing': '未配置，导入后补密码',
'import.detail.source': '来源',
'import.detail.status': '状态',
'import.detail.action': '将执行',
'import.detail.placeholder': '选择左侧别名查看详情。',
'import.detail.addressChangedSyncOnly': '地址已变化，请在「同步已有设备」里处理。',
'import.errors.head': '解析错误（{count}）',
'import.errors.more': '还有 {count} 条',
'import.files': '读取文件：{files}',
'import.row.disabled': '当前模式下不可选。',
'import.row.alreadyImported': '已导入，重复操作会被跳过。',
'import.result.summary': '新增 {added}、更新 {updated}、跳过 {skipped}、失败 {errors}',
'import.result.added': '新增',
'import.result.updated': '更新',
'import.result.skipped': '跳过',
'import.result.errors': '失败',
'import.result.none': '无',
'import.result.retryFailed': '重试失败项',
'import.result.close': '关闭',
'import.toast.done': '导入完成：新增 {added}、更新 {updated}、跳过 {skipped}',
'import.toast.synced': '同步完成：新增 {added}、更新 {updated}、跳过 {skipped}',
'import.reason.unchanged': '地址未变化',
'z.copyFailed': '复制失败：请手动选中文本复制。'
})
Object.assign(DICT.en, {
'import.title.add': 'Import SSH config',
'import.title.sync': 'Sync from SSH config',
'import.subtitle': 'Updates address, port, username and key path only; names and passwords are never overwritten.',
'import.tabsLabel': 'Import mode',
'import.tab.add': 'Add devices',
'import.tab.sync': 'Sync existing',
'import.reload': 'Read again',
'import.search': 'Search alias or address',
'import.listLabel': 'SSH config aliases',
'import.selectAll': 'Select all',
'import.clear': 'Clear',
'import.selected': '{count} selected',
'import.shortcut.hint': 'Space select · Enter import · Esc close',
'import.apply.add': 'Import selected ({count})',
'import.apply.sync': 'Sync selected ({count})',
'import.cancel': 'Cancel',
'import.loading': 'Reading SSH config…',
'import.applying': 'Writing…',
'import.error.read': 'Could not read SSH config',
'import.error.parse': 'Could not parse SSH config',
'import.error.hint': 'Next: {hint}',
'import.empty.noConfig.title': 'No ~/.ssh/config found',
'import.empty.noConfig.hint': 'Create ~/.ssh/config on this machine, then read again.',
'import.empty.none.title': 'No aliases to import',
'import.empty.none.hint': 'The config has no Host entries yet.',
'import.empty.search.title': 'No matching aliases',
'import.empty.search.hint': 'Try another keyword, or clear the search to see every alias.',
'import.empty.search.clear': 'Clear search',
'import.modehint.add': 'Nothing can be added; switch to “Sync existing” for address changes.',
'import.modehint.sync': 'No changes to sync; switch to “Add devices” for new aliases.',
'import.status.importable': 'Importable',
'import.status.imported': 'Imported',
'import.status.address-changed': 'Address changed',
'import.status.duplicate': 'Possible duplicate',
'import.status.unsupported': 'Jump host unsupported',
'import.action.add': 'Create',
'import.action.update': 'Update address',
'import.action.skip': 'Skip',
'import.detail.address': 'Address',
'import.detail.user': 'User',
'import.detail.identity': 'Private key',
'import.detail.identityMissing': 'Not configured; add a password after import',
'import.detail.source': 'Source',
'import.detail.status': 'Status',
'import.detail.action': 'Will do',
'import.detail.placeholder': 'Select an alias on the left to see details.',
'import.detail.addressChangedSyncOnly': 'The address changed; handle it in “Sync existing”.',
'import.errors.head': 'Parse errors ({count})',
'import.errors.more': '{count} more',
'import.files': 'Files read: {files}',
'import.row.disabled': 'Not selectable in this mode.',
'import.row.alreadyImported': 'Already imported; repeating it would be skipped.',
'import.result.summary': 'Added {added}, updated {updated}, skipped {skipped}, failed {errors}',
'import.result.added': 'Added',
'import.result.updated': 'Updated',
'import.result.skipped': 'Skipped',
'import.result.errors': 'Failed',
'import.result.none': 'None',
'import.result.retryFailed': 'Retry failed',
'import.result.close': 'Close',
'import.toast.done': 'Import finished: added {added}, updated {updated}, skipped {skipped}',
'import.toast.synced': 'Sync finished: added {added}, updated {updated}, skipped {skipped}',
'import.reason.unchanged': 'Address unchanged',
'z.copyFailed': 'Could not copy; select the text and copy it manually.'
})
exports.DialogRoot = DialogRoot
exports.SshDialogShell = SshDialogShell
exports.pushSshDialog = pushSshDialog
exports.closeSshDialog = closeSshDialog
exports.sshDialogToast = sshDialogToast
exports.openImportDialog = openImportDialog
exports.refreshAfterSshConfigImport = refreshAfterSshConfigImport
function knownHostsTime(value) {
const relative = fmtRelative(value)
return relative || t('common.none')
}
function groupFingerprint(value) {
const text = String(value == null ? '' : value).trim()
const match = /^(SHA256|SHA1|SHA512|MD5):(.+)$/iu.exec(text)
if (!match) return text
const chunks = match[2].replace(/\s+/gu, '').match(/.{1,4}/gu)
return chunks ? `${match[1].toUpperCase()}:${chunks.join(' ')}` : text
}
function KnownHostsDialog(props) {
const [loading, setLoading] = useState(true)
const [loadError, setLoadError] = useState(null)
const [entries, setEntries] = useState([])
const [pending, setPending] = useState([])
const [query, setQuery] = useState('')
const [copiedKey, setCopiedKey] = useState('')
const copyTimer = useRef(0)
const load = useCallback(async (silent = false) => {
if (!silent) {
setLoading(true)
setLoadError(null)
}
try {
const data = await api('GET', '/ssh-remote/known-hosts')
setEntries(Array.isArray(data && data.entries) ? data.entries : [])
setLoading(false)
} catch (error) {
setLoading(false)
if (silent) return
setLoadError({
message: errorMessage(error),
hint: error && error.hint ? error.hint : '',
code: error && error.code ? error.code : ''
})
return
}
try {
const pendingData = await api('GET', '/ssh-remote/known-hosts/pending')
setPending(Array.isArray(pendingData && pendingData.entries) ? pendingData.entries : [])
} catch (error) {
setPending([])
}
}, [])
useEffect(() => {
void load()
}, [load])
useEffect(() => () => {
if (copyTimer.current) clearTimeout(copyTimer.current)
}, [])
const copyEntry = async (entry) => {
if (!entry.fingerprint) return
let ok = false
try {
ok = await copyText(entry.fingerprint, { silent: true })
} catch (error) {
ok = false
}
if (!ok) {
sshDialogToast(t('knownHosts.copyFailed'), { tone: 'error' })
return
}
setCopiedKey(entry.hostKey)
if (copyTimer.current) clearTimeout(copyTimer.current)
copyTimer.current = setTimeout(() => setCopiedKey(''), 1500)
}
const forgetEntry = async (entry) => {
try {
const data = await api('POST', '/ssh-remote/known-hosts/forget', { hostKey: entry.hostKey })
const affected = Array.isArray(data && data.affectedHosts) ? data.affectedHosts : []
const names = (entry.hosts || [])
.filter((host) => affected.includes(host.id))
.map((host) => host.name || host.id)
.filter(Boolean)
setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
sshDialogToast(names.length > 0
? t('knownHosts.forgottenDevices', { devices: names.join('、') })
: t('knownHosts.forgotten'))
void load(true)
return { ok: true }
} catch (error) {
if (error && error.code === 'known-host-not-found') {
setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
sshDialogToast(t('knownHosts.notFoundRefreshed'), { tone: 'warn' })
void load(true)
return { ok: true }
}
return {
ok: false,
message: errorMessage(error),
code: error && error.code ? error.code : ''
}
}
}
const openForgetConfirm = (entry) => {
pushSshDialog({
render: SshConfirmDialog,
props: {
title: t('knownHosts.forgetConfirm.title'),
body: h(React.Fragment, null,
h('p', { className: 'sshR-dialog-confirm-text' }, t('knownHosts.forgetConfirm.body')),
h('p', { className: 'sshR-dialog-confirm-note' },
entry.hosts && entry.hosts.length > 0
? t('knownHosts.forgetConfirm.affected', { devices: entry.hosts.map((host) => host.name || host.id).join('、') })
: t('knownHosts.forgetConfirm.anyHost'))
),
confirmLabel: t('knownHosts.forgetConfirm.confirm'),
cancelLabel: t('knownHosts.forgetConfirm.cancel'),
danger: true,
onConfirm: () => forgetEntry(entry)
}
})
}
const confirmEntry = async (entry) => {
try {
const data = await api('POST', '/ssh-remote/known-hosts/confirm', { hostKey: entry.hostKey })
const mode = String(data && data.mode ? data.mode : '')
if (mode === 'verify') {
sshDialogToast(t('knownHosts.confirmModeVerify'), { tone: 'warn' })
void load(true)
return { ok: true }
}
if (mode === 'off') {
sshDialogToast(t('knownHosts.confirmModeOff'), { tone: 'warn' })
void load(true)
return { ok: true }
}
setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
sshDialogToast(t('knownHosts.confirmed'))
void load(true)
return { ok: true }
} catch (error) {
if (error && error.code === 'known-host-not-found') {
setEntries((old) => old.filter((row) => row.hostKey !== entry.hostKey))
sshDialogToast(t('knownHosts.notFoundRefreshed'), { tone: 'warn' })
void load(true)
return { ok: true }
}
return {
ok: false,
message: errorMessage(error),
code: error && error.code ? error.code : ''
}
}
}
const openFingerprintConfirm = (entry) => {
pushSshDialog({
render: SshConfirmDialog,
props: {
title: t('knownHosts.confirm.title'),
body: h(React.Fragment, null,
h('p', { className: 'sshR-dialog-confirm-text' },
t('knownHosts.confirm.address', { address: entry.address || entry.hostKey })),
h('p', { className: 'sshR-dialog-confirm-text' },
t('knownHosts.confirm.fingerprint', { fingerprint: entry.fingerprint || t('common.none') })),
h('p', { className: 'sshR-dialog-confirm-note', 'data-testid': 'known-hosts-confirm-not-password' },
t('knownHosts.confirm.notPassword')),
h('p', { className: 'sshR-dialog-confirm-note' }, t('knownHosts.confirm.modes'))
),
confirmLabel: t('knownHosts.confirm.confirm'),
cancelLabel: t('knownHosts.confirm.cancel'),
onConfirm: () => confirmEntry(entry)
}
})
}
const close = () => closeSshDialog(props.dialogId, null)
const needle = query.trim().toLowerCase()
const filtered = entries.filter((entry) => {
if (!needle) return true
const haystack = [
entry.address,
entry.host,
entry.fingerprint,
entry.algorithm,
...(Array.isArray(entry.hosts) ? entry.hosts.map((host) => host.name) : [])
].filter(Boolean).join(' ').toLowerCase()
return haystack.includes(needle)
})
const visibleEntries = filtered.slice(0, 200)
const rowNodes = visibleEntries.map((entry) => h('div', { className: 'sshR-known-row', key: entry.hostKey },
h('div', { className: 'sshR-known-cell' },
h('span', { className: 'sshR-known-addr', title: entry.address || entry.hostKey }, entry.address || entry.hostKey),
h('span', { className: 'sshR-known-addrsub' },
`${entry.algorithm || t('common.none')} · ${t('knownHosts.lastSeenShort')} ${knownHostsTime(entry.lastSeen)}`)
),
h('div', { className: 'sshR-known-fp' },
h('span', { className: 'sshR-known-fp-text', title: entry.fingerprint || '' }, entry.fingerprint || t('common.none')),
entry.fingerprint
? h(IconBtn, {
name: copiedKey === entry.hostKey ? 'check' : 'copy',
title: copiedKey === entry.hostKey ? t('knownHosts.copied') : t('knownHosts.copy'),
'aria-label': copiedKey === entry.hostKey ? t('knownHosts.copied') : t('knownHosts.copy'),
size: 14,
onClick: () => void copyEntry(entry)
})
: null,
copiedKey === entry.hostKey ? h('span', { className: 'sshR-known-copied' }, t('knownHosts.copied')) : null
),
h('span', { className: 'sshR-known-algo', title: entry.algorithm || '' }, entry.algorithm || t('common.none')),
h('span', { className: 'sshR-known-time', title: entry.firstSeen || '' }, knownHostsTime(entry.firstSeen)),
h('span', { className: 'sshR-known-time', title: entry.lastSeen || '' }, knownHostsTime(entry.lastSeen)),
h('div', { className: 'sshR-known-hosts' },
Array.isArray(entry.hosts) && entry.hosts.length > 0
? entry.hosts.map((host) => h(Tag, { tone: 'neutral', key: host.id || host.name }, host.name || host.id))
: h('span', { className: 'sshR-known-nohost' }, t('common.none'))
),
h('div', { className: 'sshR-known-actions' },
h(Btn, {
kind: 'outline',
size: 'sm',
title: t('knownHosts.confirm'),
'aria-label': t('knownHosts.confirmAria'),
onClick: () => openFingerprintConfirm(entry)
}, t('knownHosts.confirm')),
h(IconBtn, {
name: 'trash',
title: t('knownHosts.forget'),
'aria-label': t('knownHosts.forget'),
onClick: () => openForgetConfirm(entry)
})
)
))
const toolbar = h('div', { className: 'sshR-known-toolbar' },
h('span', { className: 'sshR-known-searchwrap', 'data-autofocus': 'true' },
h(Input, {
value: query,
onChange: setQuery,
placeholder: t('knownHosts.search'),
'aria-label': t('knownHosts.search'),
autoFocus: true,
className: 'sshR-known-search'
})
),
h('span', { className: 'sshR-known-count' }, t('knownHosts.count', { count: filtered.length }))
)
const listNode = h('div', { className: 'sshR-known-listwrap', tabIndex: 0, role: 'region', 'aria-label': t('knownHosts.title') },
visibleEntries.length > 0
? h(ScrollArea, { className: 'sshR-known-list' },
h('div', { className: 'sshR-known-head' },
h('span', null, t('knownHosts.columns.address')),
h('span', null, t('knownHosts.columns.fingerprint')),
h('span', null, t('knownHosts.columns.algorithm')),
h('span', null, t('knownHosts.columns.firstSeen')),
h('span', null, t('knownHosts.columns.lastSeen')),
h('span', null, t('knownHosts.columns.hosts')),
h('span', null, '')
),
rowNodes
)
: h(EmptyState, {
icon: h(Icon, { name: 'server', size: 20 }),
title: t('knownHosts.empty.title'),
hint: t('knownHosts.empty.hint')
})
)
const limitNote = filtered.length > 200
? h('p', { className: 'sshR-known-limit' }, t('knownHosts.limit', { count: 200 }))
: null
const pendingRows = pending.map((entry) => h('div', {
className: 'sshR-stack',
key: entry.hostKey,
'data-testid': 'known-hosts-pending-row'
},
h('div', { className: 'sshR-row' },
h('span', { className: 'sshR-known-addr', title: entry.address || entry.hostKey },
entry.address || entry.hostKey),
h('span', { className: 'sshR-caption' }, knownHostsTime(entry.at))
),
h('div', { className: 'sshR-panel-field' },
h('span', { className: 'sshR-panel-field-label' }, t('knownHosts.pending.expected')),
h('span', { className: 'sshR-known-fp-text', title: entry.expected || t('common.none') },
groupFingerprint(entry.expected) || t('common.none'))
),
h('div', { className: 'sshR-panel-field' },
h('span', { className: 'sshR-panel-field-label' }, t('knownHosts.pending.presented')),
h('span', { className: 'sshR-known-fp-text', title: entry.presented || t('common.none') },
groupFingerprint(entry.presented) || t('common.none'))
),
h('div', { className: 'sshR-known-actions' },
h(Btn, {
kind: 'outline',
size: 'sm',
title: t('knownHosts.pending.apply'),
'aria-label': t('knownHosts.pending.apply'),
onClick: () => void confirmEntry(entry)
}, t('knownHosts.pending.apply'))
)
))
const pendingNodes = pending.length > 0
? h('div', {
className: 'sshR-section sshR-stack',
'data-testid': 'known-hosts-pending',
'aria-label': t('knownHosts.pending.title')
},
h('div', { className: 'sshR-section-head' },
h(Icon, { name: 'alert', size: 14 }),
h('strong', null, t('knownHosts.pending.title'))
),
h('p', {
className: 'sshR-dialog-confirm-note',
'data-testid': 'known-hosts-pending-not-password'
}, t('knownHosts.pending.note')),
h('div', { className: 'sshR-stack', style: { maxHeight: '40vh', overflowY: 'auto' } }, pendingRows)
)
: null
const bodyNode = loading
? h('div', { className: 'sshR-dialog-state' },
h(Spinner, { size: 16 }),
h('span', { className: 'sshR-dialog-state-text' }, t('knownHosts.loading')))
: loadError
? h('div', { className: 'sshR-dialog-state' },
h(ErrorRow, {
message: t('knownHosts.error.read'),
detail: loadError.hint || loadError.message || undefined,
code: loadError.code || undefined
}),
h('div', { className: 'sshR-dialog-state-actions' },
h(Btn, { kind: 'default', onClick: () => void load() }, t('common.retry')),
h(Btn, { kind: 'outline', onClick: close }, t('knownHosts.close'))
))
: h('div', { className: 'sshR-known' },
toolbar,
h('p', { className: 'sshR-dialog-confirm-note', 'data-testid': 'known-hosts-not-password' },
t('knownHosts.note.notPassword')),
pendingNodes,
limitNote,
listNode
)
return h(SshDialogShell, {
title: t('knownHosts.title'),
subtitle: t('knownHosts.subtitle'),
width: 720,
isTop: props.isTop,
onClose: close,
actions: h(IconBtn, {
name: 'rotate',
title: t('knownHosts.refresh'),
'aria-label': t('knownHosts.refresh'),
onClick: () => void load(true)
}),
footer: h('div', { className: 'sshR-dialog-foot-actions' },
h(Btn, { kind: 'outline', onClick: close }, t('knownHosts.close'))
)
}, bodyNode)
}
function openKnownHostsDialog() {
return pushSshDialog({ render: KnownHostsDialog }).result
}
Object.assign(DICT.zh, {
'knownHosts.title': '已知主机',
'knownHosts.subtitle': '第一次连接某台设备时记录的主机密钥指纹。',
'knownHosts.search': '筛选地址、指纹或设备名',
'knownHosts.refresh': '刷新',
'knownHosts.close': '关闭',
'knownHosts.count': '共 {count} 条',
'knownHosts.limit': '记录较多，这里只显示最近 {count} 条。',
'knownHosts.columns.address': '地址',
'knownHosts.columns.fingerprint': '指纹',
'knownHosts.columns.algorithm': '算法',
'knownHosts.columns.firstSeen': '首次记录',
'knownHosts.columns.lastSeen': '最近记录',
'knownHosts.columns.hosts': '相关设备',
'knownHosts.lastSeenShort': '最近',
'knownHosts.copy': '复制指纹',
'knownHosts.copied': '已复制',
'knownHosts.copyFailed': '复制指纹失败：请手动选中指纹文本复制。',
'knownHosts.confirm': '确认指纹',
'knownHosts.confirmAria': '确认这台设备的主机密钥指纹',
'knownHosts.confirm.title': '确认主机密钥指纹？',
'knownHosts.confirm.address': '地址：{address}',
'knownHosts.confirm.fingerprint': '已记录的指纹：{fingerprint}',
'knownHosts.confirm.notPassword': '这一步不是密码：确认指纹不需要、也不接受任何密码或口令，设备的登录凭据不会被改动。',
'knownHosts.confirm.modes': '确认后按下一次连接时该设备的主机密钥校验方式处理：首次信任会记住新指纹；严格校验不会自动信任；关闭校验不记录指纹。',
'knownHosts.confirm.confirm': '确认指纹',
'knownHosts.confirm.cancel': '取消',
'knownHosts.confirmed': '已确认指纹；下次连接会按设备的校验方式重新记住它。',
'knownHosts.confirmModeVerify': '这台设备是严格校验（verify）：确认指纹不会自动信任新密钥。先把该设备改成「首次信任」连一次，再改回严格校验。',
'knownHosts.confirmModeOff': '这台设备关闭了主机密钥校验：不记录指纹，也不需要确认。',
'knownHosts.note.notPassword': '这一步不是密码：确认指纹和登录是两个步骤，确认指纹不需要、也不接受密码或口令。',
'knownHosts.pending.title': '待确认的主机密钥',
'knownHosts.pending.note': '确认指纹不是密码：这一步不需要、也不接受任何密码或口令，设备的登录凭据不会被改动。严格校验（verify）的设备不会静默信任新密钥——确认只会按设备的校验方式处理，只有「首次信任」会在下一次连接时记住它。',
'knownHosts.pending.expected': '已记录',
'knownHosts.pending.presented': '对方出示',
'knownHosts.pending.apply': '按当前校验方式处理',
'knownHosts.forget': '删除',
'knownHosts.forgetConfirm.title': '删除主机密钥指纹？',
'knownHosts.forgetConfirm.body': '删除后，下次连接这台设备会重新确认主机密钥指纹；已连接的会话不受影响。',
'knownHosts.forgetConfirm.affected': '涉及设备：{devices}',
'knownHosts.forgetConfirm.anyHost': '没有匹配的已保存设备。',
'knownHosts.forgetConfirm.confirm': '删除',
'knownHosts.forgetConfirm.cancel': '取消',
'knownHosts.forgotten': '已删除主机密钥指纹，下次连接会重新确认。',
'knownHosts.forgottenDevices': '已删除主机密钥指纹；{devices} 下次连接会重新确认。',
'knownHosts.notFoundRefreshed': '这条记录已经不存在，列表已刷新。',
'knownHosts.loading': '正在读取已知主机…',
'knownHosts.error.read': '读取已知主机失败',
'knownHosts.empty.title': '还没有记录过主机密钥指纹；第一次连接时会按设备的校验方式处理。',
'knownHosts.empty.hint': '连接过的设备会自动出现在这里。',
'knownHosts.confirm.wizardNoPending': '没找到这台设备待确认的指纹。请先重试连接以刷新待确认列表，或到「已知主机」里手动核对。',
'knownHosts.confirm.wizardReconnecting': '新的指纹已接受，正在重新连接…'
})
Object.assign(DICT.en, {
'knownHosts.title': 'Known hosts',
'knownHosts.subtitle': 'Host key fingerprints recorded the first time a device was trusted.',
'knownHosts.search': 'Filter by address, fingerprint or device',
'knownHosts.refresh': 'Refresh',
'knownHosts.close': 'Close',
'knownHosts.count': '{count} entries',
'knownHosts.limit': 'Too many records; showing the latest {count}.',
'knownHosts.columns.address': 'Address',
'knownHosts.columns.fingerprint': 'Fingerprint',
'knownHosts.columns.algorithm': 'Algorithm',
'knownHosts.columns.firstSeen': 'First seen',
'knownHosts.columns.lastSeen': 'Last seen',
'knownHosts.columns.hosts': 'Devices',
'knownHosts.lastSeenShort': 'Last seen',
'knownHosts.copy': 'Copy fingerprint',
'knownHosts.copied': 'Copied',
'knownHosts.copyFailed': 'Could not copy the fingerprint; select the text and copy it manually.',
'knownHosts.confirm': 'Confirm fingerprint',
'knownHosts.confirmAria': 'Confirm the host key fingerprint of this device',
'knownHosts.confirm.title': 'Confirm this host key fingerprint?',
'knownHosts.confirm.address': 'Address: {address}',
'knownHosts.confirm.fingerprint': 'Recorded fingerprint: {fingerprint}',
'knownHosts.confirm.notPassword': 'This step is not a password: confirming a fingerprint needs no password or passphrase and never changes the device credentials.',
'knownHosts.confirm.modes': 'After confirming, the next connection follows this device host key check mode: trust on first use remembers the new key, strict never trusts it automatically, and off records no fingerprint.',
'knownHosts.confirm.confirm': 'Confirm fingerprint',
'knownHosts.confirm.cancel': 'Cancel',
'knownHosts.confirmed': 'Fingerprint confirmed; the next connection remembers it again according to the device mode.',
'knownHosts.confirmModeVerify': 'This device uses strict host key checking (verify), which never trusts a new key automatically. Switch it to trust on first use for one connection, then back to strict.',
'knownHosts.confirmModeOff': 'Host key checking is off for this device: no fingerprint is recorded and nothing needs confirming.',
'knownHosts.note.notPassword': 'This step is not a password: confirming a fingerprint and signing in are separate, and confirming needs no password or passphrase.',
'knownHosts.pending.title': 'Host keys waiting to be confirmed',
'knownHosts.pending.note': 'Confirming a fingerprint is not a password: this step needs no password or passphrase and accepts none, and the device credentials are never changed. A device on strict checking (verify) never silently trusts a new key — confirming only follows the device check mode, and only trust on first use remembers the key on the next connection.',
'knownHosts.pending.expected': 'Recorded',
'knownHosts.pending.presented': 'Presented',
'knownHosts.pending.apply': 'Handle with the current check mode',
'knownHosts.forget': 'Delete',
'knownHosts.forgetConfirm.title': 'Delete this host key fingerprint?',
'knownHosts.forgetConfirm.body': 'After deletion, the next connection to this device will re-confirm its host key fingerprint; sessions that are already connected are unaffected.',
'knownHosts.forgetConfirm.affected': 'Affected devices: {devices}',
'knownHosts.forgetConfirm.anyHost': 'No saved device matches this address.',
'knownHosts.forgetConfirm.confirm': 'Delete',
'knownHosts.forgetConfirm.cancel': 'Cancel',
'knownHosts.forgotten': 'Host key fingerprint deleted; the next connection will re-confirm it.',
'knownHosts.forgottenDevices': 'Host key fingerprint deleted; {devices} will re-confirm it on the next connection.',
'knownHosts.notFoundRefreshed': 'That record no longer exists; the list was refreshed.',
'knownHosts.loading': 'Reading known hosts…',
'knownHosts.error.read': 'Could not read known hosts',
'knownHosts.empty.title': 'No host key fingerprints recorded yet; the first connection follows the device host key check mode.',
'knownHosts.empty.hint': 'Devices you connect to will appear here.',
'knownHosts.confirm.wizardNoPending': 'No fingerprint is waiting for this device. Retry the connection to refresh the pending list, or check it by hand in Known hosts.',
'knownHosts.confirm.wizardReconnecting': 'New fingerprint accepted; reconnecting…'
})
exports.openKnownHostsDialog = openKnownHostsDialog
function OnboardingCard({ onCreate, onDismiss }) {
const steps = [
{ title: t('onboarding.step1'), detail: t('onboarding.step1Hint') },
{ title: t('onboarding.step2'), detail: t('onboarding.step2Hint') },
{ title: t('onboarding.step3'), detail: t('onboarding.step3Hint') }
]
return h('div', { className: 'rem-onboarding', 'data-testid': 'ssh-remote-onboarding' },
h('div', { className: 'rem-onboarding-head' },
h('span', { className: 'rem-onboarding-icon' }, h(Icon, { name: 'cloud', size: 18 })),
h('div', null,
h('h3', { className: 'rem-onboarding-title' }, t('onboarding.title')),
h('p', { className: 'rem-onboarding-lead' }, t('onboarding.lead'))
)
),
h('ol', { className: 'rem-onboarding-steps' },
steps.map((step, index) => h('li', { key: step.title, className: 'rem-onboarding-step' },
h('span', { className: 'rem-onboarding-index' }, String(index + 1)),
h('div', null,
h('p', { className: 'rem-onboarding-step-title' }, step.title),
h('p', { className: 'rem-onboarding-step-detail' }, step.detail)
)
))
),
h('p', { className: 'rem-onboarding-note' }, t('onboarding.note')),
h('div', { className: 'rem-onboarding-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default',
onClick: onCreate
}, h(Icon, { name: 'plus', size: 14 }), t('z.settings.newConnection')),
h('button', {
type: 'button',
className: 'rem-device-link',
onClick: onDismiss
}, t('onboarding.dismiss'))
)
)
}
const reconnectReport = (() => {
const listeners = new Set()
const state = { phase: 'idle', busy: false, failed: [] }
const emit = () => { for (const fn of [...listeners]) { try { fn() } catch {   } } }
const set = (patch) => { Object.assign(state, patch); emit() }
const reconnectOne = async (host) => {
try {
await api('POST', '/ssh-remote/hosts/action', { id: host.id, op: 'reconnect' })
return null
} catch (error) {
return { id: host.id, name: host.name || host.host || host.id, error: errorMessage(error) }
}
}
const eligible = (host) => Boolean(host.lastOnlineAt) && host.serviceState !== 'stopped'
return {
get snapshot() { return state },
subscribe(listener) {
listeners.add(listener)
return () => listeners.delete(listener)
},
reset() { set({ phase: 'idle', busy: false, failed: [] }) },
async run() {
const marker = 'dsh-ssh-remote:startup-reconnect'
const windowMs = 10 * 60 * 1000
try {
const storage = globalThis.localStorage
const last = Number(storage?.getItem(marker)) || 0
if (last && Date.now() - last < windowMs) return state
storage?.setItem(marker, String(Date.now()))
} catch {
}
let overview = null
try {
overview = await api('GET', '/ssh-remote/overview')
} catch {
return state
}
const settings = overview?.settings || null
const hosts = Array.isArray(overview?.hosts) ? overview.hosts : []
if (settings?.startupAutoReconnect === false) return state
const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
const targets = hosts.filter((host) => {
if (!eligible(host)) return false
const seen = new Date(host.lastOnlineAt).getTime()
return Number.isFinite(seen) && seen >= cutoff
})
if (!targets.length) return state
set({ phase: 'running', busy: true, failed: [] })
const results = await Promise.all(targets.map(reconnectOne))
const failed = results.filter(Boolean)
set({ phase: failed.length ? 'failed' : 'done', busy: false, failed })
return state
},
async retry() {
if (state.busy || !state.failed.length) return state
set({ busy: true })
const results = await Promise.all(state.failed.map(reconnectOne))
const failed = results.filter(Boolean)
set({ phase: failed.length ? 'failed' : 'done', busy: false, failed })
return state
}
}
})()
function runStartupReconnect() {
return reconnectReport.run()
}
function ReconnectBanner() {
const [state, setState] = useState({ ...reconnectReport.snapshot })
useEffect(() => reconnectReport.subscribe(() => setState({ ...reconnectReport.snapshot })), [])
if (!state.failed.length) return null
return h('div', { className: 'rem-ui rem-reconnect-banner', role: 'status', 'data-testid': 'ssh-remote-reconnect' },
h(Icon, { name: 'alert', size: 15 }),
h('div', { className: 'rem-reconnect-main' },
h('p', { className: 'rem-reconnect-title' }, t('reconnect.title', { count: state.failed.length })),
h('p', { className: 'rem-reconnect-detail' },
t('reconnect.detail', { names: state.failed.map((row) => row.name).slice(0, 3).join('、') }))
),
h('div', { className: 'rem-reconnect-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary rem-btn-sm',
disabled: state.busy,
onClick: () => void reconnectReport.retry()
}, state.busy ? t('reconnect.retrying') : t('reconnect.retry')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost rem-btn-sm',
onClick: () => reconnectReport.reset()
}, t('reconnect.dismiss'))
)
)
}
Object.assign(DICT.zh, {
'terminal.title': '终端',
'terminal.connecting': '正在连接终端…',
'terminal.engineLoading': '正在加载终端引擎…',
'terminal.engineFailed': '终端引擎加载失败',
'terminal.engineHint': '检查网络后重试；若一直失败，请刷新页面',
'terminal.dead': '远端进程已结束（exit {code}）',
'terminal.deadUnknown': '远端进程已结束',
'terminal.closed': '会话已结束',
'terminal.reconnecting': '连接中断，正在重连…',
'terminal.lost': '连接已断开，会话无法恢复',
'terminal.waiting': '等待刷新',
'terminal.reopen': '重新打开',
'terminal.retryNow': '立即重试',
'terminal.copy': '复制',
'terminal.paste': '粘贴',
'terminal.clear': '清屏',
'terminal.screenReaderOn': '开启屏幕阅读器模式',
'terminal.screenReaderOff': '关闭屏幕阅读器模式',
'terminal.invalidAddress': '终端地址无效',
'terminal.limit': '终端数量已达上限',
'terminal.offline': '无法连接设备',
'terminal.openFailed': '无法打开终端'
})
Object.assign(DICT.en, {
'terminal.title': 'Terminal',
'terminal.connecting': 'Connecting terminal…',
'terminal.engineLoading': 'Loading terminal engine…',
'terminal.engineFailed': 'Terminal engine failed to load',
'terminal.engineHint': 'Check the network and retry; if it keeps failing, refresh the page',
'terminal.dead': 'Remote process ended (exit {code})',
'terminal.deadUnknown': 'Remote process ended',
'terminal.closed': 'Session ended',
'terminal.reconnecting': 'Connection lost, reconnecting…',
'terminal.lost': 'Connection lost; the session cannot be restored',
'terminal.waiting': 'Waiting to refresh',
'terminal.reopen': 'Reopen',
'terminal.retryNow': 'Retry now',
'terminal.copy': 'Copy',
'terminal.paste': 'Paste',
'terminal.clear': 'Clear',
'terminal.screenReaderOn': 'Enable screen reader mode',
'terminal.screenReaderOff': 'Disable screen reader mode',
'terminal.invalidAddress': 'Invalid terminal address',
'terminal.limit': 'Terminal limit reached',
'terminal.offline': 'Could not reach the device',
'terminal.openFailed': 'Could not open the terminal'
})
const TERMINAL_TAB_ID = 'dsh-ssh-remote-terminal'
const TERMINAL_KIND = 'dsh-ssh-remote-terminal'
const TERMINAL_ADDRESS_PREFIX = 'dsh-resource://ssh-terminal/'
const TERMINAL_HINT_STORE = 'dsh-ssh-remote.terminal-sessions'
const TERMINAL_HINT_TTL_MS = 12 * 60 * 60 * 1000
const TERMINAL_HINT_LIMIT = 40
const TERMINAL_TITLE_META_TTL_MS = 4000
const TERMINAL_OPEN_RETRY_MS = 120
const TERMINAL_OPEN_ATTEMPTS = 12
const TERMINAL_TAB_RETRY_MS = 250
const TERMINAL_TAB_ATTEMPTS = 40
const TERMINAL_TAB_REGISTER_RETRIES = 2
const terminalTitleCache = new Map()
const terminalTitleListeners = new Set()
const terminalOpenTimers = new Set()
let terminalAddressHints = null
let terminalTitleMetaRequestedAt = 0
function terminalClearOpenTimers() {
for (const id of terminalOpenTimers) clearTimeout(id)
terminalOpenTimers.clear()
}
function terminalAddress(hostId, sessionId, cwd) {
return `${TERMINAL_ADDRESS_PREFIX}${encodeURIComponent(String(hostId || ''))}/${encodeURIComponent(String(sessionId || ''))}/${encodeURIComponent(String(cwd || ''))}`
}
function parseTerminalAddress(address) {
const text = String(address || '')
if (!text.startsWith(TERMINAL_ADDRESS_PREFIX)) return null
const rest = text.slice(TERMINAL_ADDRESS_PREFIX.length)
const parts = rest.split('/')
if (parts.length !== 3) return null
try {
const hostId = decodeURIComponent(parts[0])
const sessionId = decodeURIComponent(parts[1])
const cwd = decodeURIComponent(parts[2])
return hostId && cwd ? { hostId, sessionId, cwd } : null
} catch {
return null
}
}
function terminalTabAddress(value) {
if (typeof value === 'string') return value
try {
const info = typeof value?.useTabInfo === 'function' ? value.useTabInfo() : null
return String(info?.tab?.contentId || info?.tab?.navigation?.address || '')
} catch {
return ''
}
}
function terminalDirectoryName(cwd) {
const text = String(cwd || '').replace(/\\/gu, '/')
const parts = text.split('/').filter(Boolean)
return parts.length ? parts[parts.length - 1] : text
}
function terminalNotifyTitles() {
for (const listener of [...terminalTitleListeners]) {
try { listener() } catch {   }
}
}
function terminalSubscribeTitles(listener) {
terminalTitleListeners.add(listener)
return () => terminalTitleListeners.delete(listener)
}
function terminalRememberTitle(sessionId, title) {
const key = String(sessionId || '')
const text = String(title || '')
if (!key || !text || terminalTitleCache.get(key) === text) return
terminalTitleCache.set(key, text)
terminalNotifyTitles()
}
function terminalHintStore() {
if (terminalAddressHints) return terminalAddressHints
const hints = new Map()
try {
const raw = window.sessionStorage.getItem(TERMINAL_HINT_STORE)
const parsed = raw ? JSON.parse(raw) : null
if (parsed && typeof parsed === 'object') {
const now = Date.now()
for (const [key, value] of Object.entries(parsed)) {
if (!value || typeof value !== 'object') continue
const sessionId = String(value.sessionId || '')
const at = Number(value.at) || 0
if (!sessionId || now - at > TERMINAL_HINT_TTL_MS) continue
hints.set(key, { sessionId, title: String(value.title || ''), at })
}
}
} catch {
}
terminalAddressHints = hints
return hints
}
function terminalPersistHints() {
const hints = terminalHintStore()
const record = {}
for (const [key, value] of [...hints.entries()]
.sort((left, right) => right[1].at - left[1].at)
.slice(0, TERMINAL_HINT_LIMIT)) {
record[key] = value
}
try {
window.sessionStorage.setItem(TERMINAL_HINT_STORE, JSON.stringify(record))
} catch {
}
}
function terminalHintKey(coords) {
if (!coords?.hostId || !coords?.cwd) return ''
return terminalAddress(coords.hostId, '', coords.cwd)
}
function terminalRememberSessionAddress(coords, sessionId, title) {
const key = terminalHintKey(coords)
const id = String(sessionId || '')
if (!key || !id) return
const hints = terminalHintStore()
hints.set(key, { sessionId: id, title: String(title || ''), at: Date.now() })
terminalPersistHints()
}
function terminalRecallSessionAddress(coords) {
const key = terminalHintKey(coords)
if (!key) return null
const hints = terminalHintStore()
const hint = hints.get(key)
if (!hint) return null
if (Date.now() - hint.at > TERMINAL_HINT_TTL_MS) {
hints.delete(key)
terminalPersistHints()
return null
}
return hint
}
function terminalPurgeSessionAddress(coords) {
const key = terminalHintKey(coords)
if (!key) return false
const hints = terminalHintStore()
if (!hints.delete(key)) return false
terminalPersistHints()
return true
}
function terminalPanelData() {
try {
if (!panelStore || typeof panelStore.getSnapshot !== 'function') return null
const snapshot = panelStore.getSnapshot()
const data = snapshot?.data
return data && typeof data === 'object' ? data : null
} catch {
return null
}
}
function terminalRowMetaSnapshot() {
try {
if (!rowMeta || !Array.isArray(rowMeta.workspaces) || !rowMeta.workspaces.length) return null
return rowMeta
} catch {
return null
}
}
function terminalPrimeTitleMeta() {
const now = Date.now()
if (now - terminalTitleMetaRequestedAt < TERMINAL_TITLE_META_TTL_MS) return
terminalTitleMetaRequestedAt = now
try {
if (typeof loadRowMeta !== 'function') return
void loadRowMeta().then(terminalNotifyTitles).catch(() => {})
} catch {
}
}
function terminalTitleFromMeta(meta, coords) {
if (!meta || !coords) return ''
const hosts = Array.isArray(meta.hosts) ? meta.hosts : []
const host = hosts.find((row) => row && row.id === coords.hostId) || null
const device = String(host?.name || host?.host || host?.id || '')
if (!device) return ''
const workspaces = Array.isArray(meta.workspaces) ? meta.workspaces : []
const project = workspaces.find((row) => row && row.hostId === coords.hostId && row.remotePath === coords.cwd)
if (project && project.name) return `${project.name} · ${device}`
const directory = terminalDirectoryName(coords.cwd)
return directory ? `${device} · ${directory}` : device
}
function terminalTitleFor(coords) {
if (!coords) return t('terminal.title')
const known = coords.sessionId ? terminalTitleCache.get(coords.sessionId) : ''
if (known) return known
const hint = terminalRecallSessionAddress(coords)
if (hint?.title) return hint.title
const built = terminalTitleFromMeta(terminalPanelData(), coords)
|| terminalTitleFromMeta(terminalRowMetaSnapshot(), coords)
if (built) return built
terminalPrimeTitleMeta()
return t('terminal.title')
}
function terminalTabTitle(value) {
return terminalTitleFor(parseTerminalAddress(terminalTabAddress(value)))
}
function TerminalTabTitle(props) {
const [, setRevision] = useState(0)
useEffect(() => terminalSubscribeTitles(() => setRevision((value) => value + 1)), [])
const coords = parseTerminalAddress(terminalTabAddress(props))
return h('span', { className: 'sshR-terminal-title', title: coords?.cwd || '' }, terminalTitleFor(coords))
}
function terminalTabInfo(props) {
try {
return typeof props?.useTabInfo === 'function' ? props.useTabInfo() : null
} catch {
return null
}
}
function TerminalTabBody(props) {
const info = terminalTabInfo(props)
const tab = info?.tab
const address = String(tab?.contentId || tab?.navigation?.address || terminalTabAddress(props))
const visible = tab?.visible !== false
return h(TerminalView, {
address,
visible,
tabId: String(tab?.id || ''),
tabActions: tab?.actions || null
})
}
function terminalTabCloseHandler(_conversationSessionId, tab) {
const coords = parseTerminalAddress(String(tab?.contentId || ''))
const id = String(coords?.sessionId || '')
if (!coords || !id) return
terminalPurgeSessionAddress(coords)
terminalTitleCache.delete(id)
terminalNotifyTitles()
try {
void terminalForgetSession(id)
terminalFetchJson('POST', '/ssh-remote/terminal/close', { id }, { timeoutMs: 10000 })
.catch((error) => console.warn('[dsh-ssh-remote] closing the terminal failed', error))
} catch (error) {
console.warn('[dsh-ssh-remote] closing the terminal failed', error)
}
}
function openRemoteTerminal(options) {
const hostId = String(options?.hostId || '')
const cwd = String(options?.cwd || '')
const sessionId = String(options?.sessionId || '')
if (!hostId || !cwd) return false
let right = null
try { right = runtimeCtx?.get?.('sidebarRight') || null } catch { right = null }
if (!right || (typeof right.openResource !== 'function' && typeof right.openTab !== 'function')) {
console.warn('[dsh-ssh-remote] terminal tab is not available')
return false
}
const address = terminalAddress(hostId, sessionId, cwd)
terminalClearOpenTimers()
let attempts = 0
let openTimer = 0
const show = () => {
terminalOpenTimers.delete(openTimer)
openTimer = 0
try {
if (typeof right.openResource === 'function') {
right.openResource(address, { kind: TERMINAL_KIND })
} else {
right.openTab(TERMINAL_KIND, { params: { hostId, cwd, sessionId } })
}
} catch (error) {
attempts += 1
if (attempts >= TERMINAL_OPEN_ATTEMPTS) {
console.warn('[dsh-ssh-remote] opening the terminal tab failed', error)
return
}
openTimer = setTimeout(show, TERMINAL_OPEN_RETRY_MS)
terminalOpenTimers.add(openTimer)
}
}
openTimer = setTimeout(show, TERMINAL_OPEN_RETRY_MS)
terminalOpenTimers.add(openTimer)
return true
}
function registerTerminalTabs(ctx) {
let disposed = false
let timer = 0
let attempts = 0
let tabTypesReady = false
let closeReady = false
const disposers = []
const clearTimer = () => {
if (!timer) return
clearTimeout(timer)
timer = 0
}
const uninstall = () => {
disposed = true
clearTimer()
terminalClearOpenTimers()
for (const dispose of disposers.splice(0)) {
try { dispose() } catch {   }
}
}
const schedule = (delayMs = TERMINAL_TAB_RETRY_MS) => {
if (disposed || timer) return
timer = setTimeout(attempt, delayMs)
}
const scheduleAvailabilityRetry = () => {
attempts += 1
if (attempts < TERMINAL_TAB_ATTEMPTS) schedule()
}
let registerFailures = 0
const retryRegistration = (error) => {
registerFailures += 1
if (registerFailures > TERMINAL_TAB_REGISTER_RETRIES) {
console.warn('[dsh-ssh-remote] terminal tab registration failed', error)
return
}
schedule(TERMINAL_TAB_RETRY_MS * registerFailures)
}
const registerClose = () => {
if (closeReady || disposed) return
let right = null
try { right = ctx.get('sidebarRight') } catch { right = null }
if (!right || typeof right.registerCloseHandler !== 'function') return
try {
const dispose = right.registerCloseHandler(TERMINAL_KIND, terminalTabCloseHandler)
if (typeof dispose === 'function') disposers.push(dispose)
} catch (error) {
console.warn('[dsh-ssh-remote] terminal close handler registration failed', error)
}
closeReady = true
}
const attempt = () => {
timer = 0
if (disposed) return
if (!tabTypesReady) {
let tabTypes = null
try { tabTypes = ctx.get('sidebarRightTabs') } catch { tabTypes = null }
let slots = null
try { slots = ctx.get('slots') } catch { slots = null }
if (!tabTypes || typeof tabTypes.register !== 'function' || !slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') {
scheduleAvailabilityRetry()
return
}
const mark = disposers.length
try {
const dispose = tabTypes.register({
id: TERMINAL_TAB_ID,
kind: TERMINAL_KIND,
patterns: [`${TERMINAL_ADDRESS_PREFIX}**`],
canOpen: (address) => parseTerminalAddress(address) !== null,
title: terminalTabTitle,
priority: 'extension',
keepMounted: true
})
if (typeof dispose === 'function') disposers.push(dispose)
const bodyDispose = slots.inject('sidebar.right.pane.tab', () => slots.register({
name: 'sidebar.right.pane.tab',
key: TERMINAL_TAB_ID
}, TerminalTabBody))
if (typeof bodyDispose === 'function') disposers.push(bodyDispose)
const titleDispose = slots.inject('sidebar.right.pane.tab.title', () => slots.register({
name: 'sidebar.right.pane.tab.title',
key: TERMINAL_TAB_ID
}, TerminalTabTitle))
if (typeof titleDispose === 'function') disposers.push(titleDispose)
tabTypesReady = true
} catch (error) {
for (const dispose of disposers.splice(mark)) {
try { dispose() } catch {   }
}
retryRegistration(error)
return
}
}
if (!closeReady) registerClose()
if (!closeReady) scheduleAvailabilityRetry()
}
attempt()
return uninstall
}
function browserPathContext(listing, platform) {
const context = {
cwd: String(listing?.path || ''),
homeDir: String(listing?.home || '')
}
if (platform === 'win32' || platform === 'posix') context.platform = platform
return context
}
function pathPlatformOf(hostPlatform) {
const value = String(hostPlatform || '').trim()
if (!value) return ''
return value === 'win32' ? 'win32' : 'posix'
}
Object.assign(DICT.zh, {
'z.browserFilterEmpty': '没有匹配「{query}」的目录',
'z.browserFilterGo': '过滤目录',
'z.browserPathNoCwd': '还没读到当前目录，暂时无法解析相对路径；先列出一个目录再试'
})
Object.assign(DICT.en, {
'z.browserFilterEmpty': 'No folders match "{query}"',
'z.browserFilterGo': 'Filter folders',
'z.browserPathNoCwd': 'The current directory is not known yet, so a relative path cannot be resolved. List a directory first.'
})
function browserPathIntent(raw, listing, platform) {
const context = browserPathContext(listing, platform)
const { kind, value } = classifyPathInput(raw, context)
if (kind === 'search') return { kind, query: value, target: '', message: '' }
const target = resolvePathInput(raw, context)
if (target) return { kind, query: '', target, message: '' }
if (kind === 'relative') return { kind, query: '', target: '', message: t('z.browserPathNoCwd') }
return { kind, query: '', target: value, message: '' }
}
function remoteBrowserErrorHint(error) {
const source = error || {}
const english = typeof isEnglishUi === 'function' ? isEnglishUi() : false
const hint = english ? (source.hintEn || source.hint) : (source.hint || source.hintEn)
const detail = typeof errorDetailOf === 'function' ? errorDetailOf(source) : ''
return [hint ? String(hint) : '', detail ? String(detail) : ''].filter(Boolean).join(' · ')
}
function RemoteBrowser({ hostId, value, onChange, request, allowMissing = false, onNavState }) {
const [listing, setListing] = useState(null)
const [loading, setLoading] = useState(false)
const [error, setError] = useState(null)
const [draft, setDraft] = useState(value || '~')
const [query, setQuery] = useState('')
const [notice, setNotice] = useState('')
const [showHidden, setShowHidden] = useState(false)
const seqRef = useRef(0)
const load = useCallback(async (path) => {
if (!hostId) return false
seqRef.current += 1
const seq = seqRef.current
setLoading(true); setError(null); setQuery(''); setNotice('')
try {
const data = await api('GET', `/ssh-remote/remote/list?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path || '~')}`)
if (seq !== seqRef.current) return false
setListing(data)
setDraft(data.path)
onChange(data.path)
onNavState?.(true)
return true
} catch (err) {
if (seq !== seqRef.current) return false
setError(err && typeof err === 'object' ? err : { message: errorMessage(err) })
onNavState?.(false)
return false
} finally {
if (seq === seqRef.current) setLoading(false)
}
}, [hostId, onChange, onNavState])
useEffect(() => () => { seqRef.current += 1 }, [hostId])
const retry = useCallback(() => { void load(draft || value || '~') }, [draft, value, load])
useEffect(() => {
if (hostId) void load(value || '~')
}, [hostId])
useEffect(() => {
if (hostId && request?.path) void load(request.path)
}, [request?.key])
const submit = useCallback((raw) => {
const intent = browserPathIntent(raw, listing)
if (intent.kind === 'search') {
setNotice('')
setQuery(intent.query)
return
}
if (!intent.target) { setNotice(intent.message); return }
void load(intent.target)
}, [listing, load])
const needle = query.toLowerCase()
const entries = (listing?.entries || [])
.filter((entry) => entry.dir && (showHidden || !entry.hidden))
.filter((entry) => !needle || entry.name.toLowerCase().includes(needle))
const goLabel = browserPathIntent(draft, listing).kind === 'search' ? t('z.browserFilterGo') : t('z.browserGo')
return h('div', { className: 'rem-browser' },
h('div', { className: 'rem-browser-form' },
h('input', {
className: 'rem-input mono',
value: draft,
placeholder: t('z.folder.pathPlaceholder'),
'aria-label': t('z.folder.pathPlaceholder'),
spellCheck: false,
onChange: (event) => setDraft(event.target.value),
onKeyDown: (event) => {
if (event.key !== 'Enter') return
event.preventDefault()
submit(draft)
}
}),
h('div', { className: 'rem-browser-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary',
disabled: loading || !draft.trim(),
onClick: () => submit(draft)
}, goLabel),
h('button', {
type: 'button',
className: `rem-btn ${showHidden ? 'rem-btn-secondary' : 'rem-btn-ghost'}`,
'aria-pressed': showHidden ? 'true' : 'false',
onClick: () => setShowHidden((old) => !old)
}, showHidden ? t('z.browserHideHidden') : t('z.browserShowHidden'))
)
),
error ? h(ErrorRow, {
message: errorMessage(error),
detail: remoteBrowserErrorHint(error) || undefined,
code: error && error.code ? String(error.code) : undefined,
onRetry: retry,
className: 'rem-browser-error'
}) : null,
notice ? h('div', { className: 'rem-browser-error', role: 'alert' }, notice) : null,
h('div', { className: 'rem-browser-list' },
listing?.parent ? h('button', { type: 'button', className: 'rem-browser-row rem-browser-up', onClick: () => void load(listing.parent) },
h(Icon, { name: 'folder', size: 16 }),
h('span', null, t('z.browserParent'))
) : null,
loading ? h('div', { className: 'rem-browser-empty', role: 'status', 'aria-busy': 'true' }, t('z.browserLoading')) : null,
!loading && entries.length === 0
? h('div', { className: 'rem-browser-empty' }, query ? t('z.browserFilterEmpty', { query }) : t('z.browserNoSubdirs'))
: null,
entries.map((entry) => h('button', {
key: entry.path,
type: 'button',
className: 'rem-browser-row',
onClick: () => void load(entry.path)
},
h(Icon, { name: 'folder', size: 16 }),
h('span', null, entry.name)
))
)
)
}
const ICONS = {
search: [['circle', { cx: 11, cy: 11, r: 8 }], ['path', { d: 'm21 21-4.3-4.3' }]],
terminal: [['path', { d: 'm4 17 6-6-6-6' }], ['path', { d: 'M12 19h8' }]],
plus: [['path', { d: 'M5 12h14' }], ['path', { d: 'M12 5v14' }]],
folder: [['path', { d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' }]],
folderPlus: [['path', { d: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z' }], ['path', { d: 'M12 10v6' }], ['path', { d: 'M9 13h6' }]],
monitor: [['rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }], ['path', { d: 'M8 21h8' }], ['path', { d: 'M12 17v4' }]],
desktop: [['rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }], ['path', { d: 'M8 21h8' }], ['path', { d: 'M12 17v4' }]],
check: [['path', { d: 'M20 6 9 17l-5-5' }]],
x: [['path', { d: 'M18 6 6 18' }], ['path', { d: 'm6 6 12 12' }]],
minus: [['path', { d: 'M5 12h14' }]],
loader: [['path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' }]],
alert: [['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }], ['path', { d: 'M12 9v4' }], ['path', { d: 'M12 17h.01' }]],
info: [['circle', { cx: 12, cy: 12, r: 10 }], ['path', { d: 'M12 16v-4' }], ['path', { d: 'M12 8h.01' }]],
eye: [['path', { d: 'M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0' }], ['circle', { cx: 12, cy: 12, r: 3 }]],
gitBranch: [['line', { x1: 6, y1: 3, x2: 6, y2: 15 }], ['circle', { cx: 18, cy: 6, r: 3 }], ['circle', { cx: 6, cy: 18, r: 3 }], ['path', { d: 'M18 9a9 9 0 0 1-9 9' }]],
eyeOff: [['path', { d: 'M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49' }], ['path', { d: 'M14.084 14.158a3 3 0 0 1-4.242-4.242' }], ['path', { d: 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143' }], ['path', { d: 'm2 2 20 20' }]],
chevronDown: [['path', { d: 'm6 9 6 6 6-6' }]],
chevronUp: [['path', { d: 'm18 15-6-6-6 6' }]],
chevronRight: [['path', { d: 'm9 18 6-6-6-6' }]],
chevronLeft: [['path', { d: 'm15 18-6-6 6-6' }]],
server: [['rect', { x: 2, y: 2, width: 20, height: 8, rx: 2, ry: 2 }], ['rect', { x: 2, y: 14, width: 20, height: 8, rx: 2, ry: 2 }], ['path', { d: 'M6 6h.01' }], ['path', { d: 'M6 18h.01' }]],
cloud: [['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }]],
more: [['path', { d: 'M5 12h.01' }], ['path', { d: 'M12 12h.01' }], ['path', { d: 'M19 12h.01' }]],
squareTerminal: [['path', { d: 'm7 11 2-2-2-2' }], ['path', { d: 'M11 13h4' }], ['rect', { width: 18, height: 18, x: 3, y: 3, rx: 2 }]],
box: [['path', { d: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z' }], ['path', { d: 'm3.3 7 8.7 5 8.7-5' }], ['path', { d: 'M12 22V12' }]],
file: [['path', { d: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z' }], ['path', { d: 'M14 2v4a2 2 0 0 0 2 2h4' }]],
edit: [['path', { d: 'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z' }], ['path', { d: 'm15 5 4 4' }]],
pin: [['path', { d: 'M12 17v5' }], ['path', { d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' }]],
trash: [['path', { d: 'M3 6h18' }], ['path', { d: 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6' }], ['path', { d: 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2' }]],
copy: [['rect', { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }], ['path', { d: 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2' }]],
power: [['path', { d: 'M12 2v10' }], ['path', { d: 'M18.4 6.6a9 9 0 1 1-12.77.04' }]],
rotate: [['path', { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }], ['path', { d: 'M3 3v5h5' }]],
}
function Icon({ name, size = 14, className }) {
const children = (ICONS[name] || []).map(([tag, attrs], index) => h(tag, { key: index, ...attrs }))
return h('svg', {
className,
width: size,
height: size,
viewBox: '0 0 24 24',
fill: 'none',
stroke: 'currentColor',
strokeWidth: 2,
strokeLinecap: 'round',
strokeLinejoin: 'round',
'aria-hidden': 'true'
}, children)
}
function Spinner({ className = 'rem-spin' }) {
return h(Icon, { name: 'loader', size: 14, className })
}
function StatusBadge({ tone = 'neutral', children, dot = true, icon }) {
return h('span', { className: `rem-badge rem-badge-${tone}` },
icon ? h(Icon, { name: icon, size: 12 }) : (dot ? h('span', { className: 'rem-badge-dot' }) : null),
h('span', null, children)
)
}
function WizardSteps({ step }) {
const current = step === 'directory' ? 2 : (step === 'device' ? 0 : 1)
const labels = [t('z.wizard.device'), t('z.wizard.connect'), t('z.wizard.directory')]
return h('nav', { className: 'rem-wizard-nav', 'aria-label': t('z.wizard') },
h('ol', { className: 'rem-wizard' }, labels.map((label, index) =>
h('li', { key: label, 'data-current': index === current ? 'true' : undefined },
index > 0 ? h('span', { className: 'rem-wizard-sep' }) : null,
h('span', { className: 'rem-wizard-dot' }, index < current ? h(Icon, { name: 'check', size: 10 }) : String(index + 1)),
h('span', null, label)
)))
)
}
function FieldError({ message }) {
if (!message) return null
return h('p', { className: 'rem-field-err' }, h(Icon, { name: 'alert', size: 14 }), h('span', null, message))
}
function EyeIcon({ off }) {
return h(Icon, { name: off ? 'eyeOff' : 'eye', size: 16 })
}
function emptyConnectForm() {
return { ...emptyHostForm(), username: '', password: '' }
}
function isValidWslUserClient(value) {
const text = String(value ?? '').trim()
if (text.length === 0 || text.length > 64) return false
if (text.includes(':') || text.includes('/') || text.includes('\\')) return false
for (const character of text) {
const codePoint = character.codePointAt(0) ?? 0
if (codePoint < 32 || codePoint === 127) return false
}
return true
}
function kindOfrow(row) {
return row?.kind === 'wsl' || row?.kind === 'docker' ? row.kind : 'ssh'
}
function targetLabelFor(row) {
if (!row) return ''
const kind = kindOfrow(row)
if (kind === 'wsl') {
const distro = row.distro === undefined ? row.wslDistro : row.distro
const user = row.user === undefined ? row.wslUser : row.user
return ['WSL', String(distro || '').trim() || 'default', String(user || '').trim()].filter(Boolean).join(' · ')
}
if (kind === 'docker') {
const container = row.dockerMode === 'manual' ? row.manualContainer : (row.container || row.manualContainer)
return `Docker · ${String(container || '').trim() || 'container'}`
}
return `${row.username || 'user'}@${row.host || 'host'}:${row.port || 22}`
}
function kindLabel(kind) {
return kind === 'wsl' ? t('z.wsl') : kind === 'docker' ? t('z.docker') : t('z.ssh')
}
function kindIconName(kind) {
return kind === 'wsl' ? 'squareTerminal' : kind === 'docker' ? 'box' : 'server'
}
let backendPlatform = ''
const platformListeners = new Set()
function setBackendPlatform(value) {
const next = String(value || '').trim()
if (!next || next === backendPlatform) return
backendPlatform = next
for (const listener of platformListeners) listener()
}
function useBackendPlatform() {
const [, force] = useState(0)
useEffect(() => {
const listener = () => force((value) => value + 1)
platformListeners.add(listener)
return () => platformListeners.delete(listener)
}, [])
return backendPlatform
}
function isWindowsClient() {
return typeof navigator !== 'undefined' && /Windows/iu.test(navigator.userAgent || '')
}
function supportsWsl() {
return backendPlatform ? backendPlatform === 'win32' : isWindowsClient()
}
function visibleHosts(rows) {
return (rows || []).filter((row) => supportsWsl() || kindOfrow(row) !== 'wsl')
}
function parseSshPaste(text) {
const value = String(text ?? '').trim()
if (!value) return null
const commandMatch = /^ssh\s+(.+)$/u.exec(value)
if (commandMatch) {
const tokens = commandMatch[1].split(/\s+/u)
let target = ''
let port = ''
for (let index = 0; index < tokens.length; index += 1) {
const token = tokens[index]
if (token === '-p') {
port = tokens[index + 1] ?? ''
if (!port) return null
index += 1
} else if (token.startsWith('-') || target) return null
else target = token
}
if (!target) return null
const parsed = parseSshPasteTarget(target)
if (!parsed) return null
if (port && !/^\d+$/u.test(port)) return null
return port ? { ...parsed, port } : parsed
}
const parsed = parseSshPasteTarget(value)
return parsed && (parsed.username || parsed.port) ? parsed : null
}
function parseSshPasteTarget(value) {
const match = /^(?:([^@\s:/]+)@)?(\[[^\]\s]+\]|[^:@\s[\]/]+)(?::([^:\s]+))?$/u.exec(value)
if (!match) return null
const [, username, rawHost = '', port] = match
if (port && !/^\d+$/u.test(port)) return null
if (port && !(Number(port) >= 1 && Number(port) <= 65535)) return null
return {
host: rawHost.startsWith('[') ? rawHost.slice(1, -1) : rawHost,
...(username ? { username } : {}),
...(port ? { port } : {})
}
}
function phaseChannelLabel(kind) {
return kind === 'wsl' ? t('z.phase.wsl') : kind === 'docker' ? t('z.phase.docker') : t('z.phase.ssh')
}
const STAGE_TAG_MAP = {
probe: 'channel',
channel: 'channel',
'directory-record': 'identify',
preflight: 'deploy',
download: 'deploy',
upload: 'deploy',
extract: 'deploy',
'verify-archive': 'deploy',
verify: 'deploy',
install: 'deploy',
daemon: 'handshake',
restart: 'handshake',
'protocol-handshake': 'handshake',
'publish-online': 'handshake',
workspace: 'workspace'
}
const TAGGED_LINE_RE = /^\[ssh-remote:([a-z-]+)\]\s*/u
function parseStageTags(lines) {
const info = {}
for (const raw of lines) {
const match = TAGGED_LINE_RE.exec(raw)
if (!match) continue
const stage = STAGE_TAG_MAP[match[1]]
if (!stage) continue
const percentMatch = raw.match(/(\d+(?:\.\d+)?)\s*%/u)
const sizeMatch = raw.match(/(\d+(?:\.\d+)?)\s*MB/u)
info[stage] = {
rawPhase: match[1],
line: raw.replace(TAGGED_LINE_RE, ''),
percent: percentMatch ? percentMatch[1] : null,
detail: sizeMatch ? `${sizeMatch[1]} MB` : null
}
}
return info
}
function stageSubMessage(row, ctx) {
const tagInfo = ctx.tags[row.key]
if (row.key === 'channel' && row.status === 'complete') {
const kind = ctx.kind === 'server' ? '' : ctx.kind
return kind ? t(`z.phaseSub.${kind}`) : t('z.status.connected')
}
if (row.key === 'identify') {
if (ctx.device) return t('z.phaseSub.identifyExisting', { device: ctx.device })
if (ctx.confirmPending) return t('z.phaseSub.identifyNew')
return ''
}
if (row.key === 'deploy') {
if (ctx.failed) return t('z.phaseSub.uploadFailed', { reason: ctx.error || '' })
if (ctx.confirmPending) return t('z.phaseSub.deployWaitingConfirm')
if (row.status === 'active' && tagInfo) {
const map = {
extract: 'z.phaseSub.extracting',
'verify-archive': 'z.phaseSub.verifyingArchive',
verify: 'z.phaseSub.verifyingFiles',
install: 'z.phaseSub.installed'
}
if (tagInfo.rawPhase === 'download' || tagInfo.rawPhase === 'upload') {
const base = t(tagInfo.rawPhase === 'download' ? 'z.phaseSub.downloading' : 'z.phaseSub.uploading')
if (tagInfo.percent) {
const percent = Number(tagInfo.percent)
const startedAt = Number(row.times?.start) || 0
const elapsedSeconds = startedAt && ctx.now ? Math.max(1, Math.round((ctx.now - startedAt) / 1000)) : 0
const left = elapsedSeconds && percent >= 5 && percent < 100
? Math.round((elapsedSeconds * (100 - percent)) / percent)
: 0
return left >= 5 ? `${base} ${tagInfo.percent}% · ${t('z.etaLeft', { left: fmtUptime(left) })}` : `${base} ${tagInfo.percent}%`
}
if (tagInfo.detail) return `${base}（${tagInfo.detail}）`
return base
}
if (map[tagInfo.rawPhase]) return t(map[tagInfo.rawPhase])
return tagInfo.line || ''
}
return ''
}
if (row.key === 'handshake' && row.status === 'active' && tagInfo?.rawPhase === 'restart') {
return t('z.phaseSub.restarting')
}
if (row.key === 'handshake' && row.status === 'complete') {
return t('z.phaseSub.readyOnline')
}
if (row.key === 'workspace' && row.status === 'active' && ctx.path) {
return t('z.phaseSub.workspaceReading', { path: ctx.path })
}
return ''
}
function anchoredMenuNextIndex(length, current, key) {
if (!Number.isFinite(length) || length <= 0) return -1
const size = Math.floor(length)
if (key === 'Home') return 0
if (key === 'End') return size - 1
if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % size
if (key === 'ArrowUp') return current < 0 ? size - 1 : (current - 1 + size) % size
return -1
}
const ANCHORED_MENU_ITEMS = '[role="menuitem"]:not([disabled]),[role="option"]:not([disabled]),button:not([disabled])'
function AnchoredMenu({
open,
anchorRef,
width,
align = 'start',
className,
onClose,
children,
estimatedHeight = 280,
role = 'menu',
ariaLabel,
ariaLabelledby,
menuId,
autoFocus = true
}) {
const [box, setBox] = useState(null)
const menuRef = useRef(null)
const focusDoneRef = useRef(false)
useEffect(() => {
if (!open) { setBox(null); return undefined }
const update = () => {
const rect = anchorRef.current?.getBoundingClientRect()
if (!rect) return
const menuWidth = width || rect.width
let left = align === 'end' ? rect.right - menuWidth : rect.left
left = Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8))
const menuHeight = Math.min(estimatedHeight, window.innerHeight - 16)
let top = rect.bottom + 6
if (top + menuHeight > window.innerHeight - 8) {
top = Math.max(8, Math.min(rect.top - menuHeight - 6, window.innerHeight - menuHeight - 8))
}
setBox({ position: 'fixed', left, top, width: menuWidth, zIndex: 72 })
}
update()
window.addEventListener('resize', update)
window.addEventListener('scroll', update, true)
return () => {
window.removeEventListener('resize', update)
window.removeEventListener('scroll', update, true)
}
}, [open, anchorRef, width, align, estimatedHeight])
useEffect(() => {
if (!open) { focusDoneRef.current = false; return undefined }
if (!box) return undefined
const menu = menuRef.current
if (!menu) return undefined
if (autoFocus && !focusDoneRef.current) {
focusDoneRef.current = true
const first = typeof menu.querySelector === 'function' ? menu.querySelector(ANCHORED_MENU_ITEMS) : null
if (first && typeof first.focus === 'function') first.focus()
}
const focusAnchor = () => {
const anchor = anchorRef && anchorRef.current
if (anchor && typeof anchor.focus === 'function') anchor.focus()
}
const onKey = (event) => {
if (event.key === 'Escape' || event.key === 'Tab') {
if (event.key === 'Escape' && typeof event.preventDefault === 'function') event.preventDefault()
if (onClose) onClose()
focusAnchor()
return
}
if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
const items = typeof menu.querySelectorAll === 'function' ? [...menu.querySelectorAll(ANCHORED_MENU_ITEMS)] : []
if (items.length === 0) return
const current = items.indexOf(typeof document === 'undefined' ? null : document.activeElement)
const next = anchoredMenuNextIndex(items.length, current, event.key)
if (next < 0) return
if (typeof event.preventDefault === 'function') event.preventDefault()
const target = items[next]
if (target && typeof target.focus === 'function') target.focus()
}
document.addEventListener('keydown', onKey)
return () => document.removeEventListener('keydown', onKey)
}, [open, box, autoFocus, anchorRef, onClose])
if (!open || !box) return null
return h('div', {
ref: menuRef,
id: menuId,
className: `rem-floating-menu${className ? ` ${className}` : ''}`,
style: box,
role,
'aria-label': ariaLabel || undefined,
'aria-labelledby': ariaLabelledby || undefined,
'data-rem-popover': 'true',
onMouseDown: (event) => event.stopPropagation()
}, children)
}
function DeviceLabel({ label, status, local = false }) {
return h('span', { className: 'rem-device-label' },
h(Icon, { name: local ? 'desktop' : 'server', size: 16 }),
h('span', { className: 'rem-device-label-name' }, label),
status
? h('span', { className: 'rem-device-status', 'data-status': status },
h('span', { className: 'rem-device-status-dot' }),
h('span', { className: status === 'online' ? 'sr-only' : '' }, t(`z.project.deviceStatus.${status}`)))
: null
)
}
function projectBaseName(path) {
const parts = String(path || '').split(/[\\/]/u).filter(Boolean)
return parts[parts.length - 1] || String(path || '')
}
const TERMINAL_ANSI_PALETTE = {
black: '#2e3436',
red: '#cc0000',
green: '#4e9a06',
yellow: '#c4a000',
blue: '#3465a4',
magenta: '#75507b',
cyan: '#06989a',
white: '#d3d7cf',
brightBlack: '#555753',
brightRed: '#ef2929',
brightGreen: '#8ae234',
brightYellow: '#fce94f',
brightBlue: '#729fcf',
brightMagenta: '#ad7fa8',
brightCyan: '#34e2e2',
brightWhite: '#eeeeec'
}
const TERMINAL_DEFAULT_FONT_SIZE = 13
const TERMINAL_DEFAULT_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
const TERMINAL_MIN_FONT_SIZE = 8
const TERMINAL_MAX_FONT_SIZE = 40
const TERMINAL_FIT_DEBOUNCE_MS = 150
const TERMINAL_INPUT_BATCH_MS = 16
const TERMINAL_INPUT_CHUNK_BYTES = 48 * 1024
const TERMINAL_INPUT_RETRY_MS = 400
const TERMINAL_INPUT_BACKLOG_LIMIT = 128 * 1024
const TERMINAL_LONG_WAIT_MS = 15000
const TERMINAL_SHORT_WAIT_MS = 1000
const TERMINAL_SHORT_POLL_GAP_MS = 6000
const TERMINAL_POLL_LIMIT = 4
const TERMINAL_RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 10000]
const TERMINAL_REQUEST_TIMEOUT_MS = 15000
const TERMINAL_READ_TIMEOUT_SLACK_MS = 10000
const TERMINAL_ENGINE_LOAD_TIMEOUT_MS = 20000
const TERMINAL_SCREEN_READER_STORE = 'dsh-ssh-remote.terminal-screen-reader'
function terminalScreenReaderEnabled() {
try {
return window.localStorage.getItem(TERMINAL_SCREEN_READER_STORE) === '1'
} catch {
return false
}
}
function terminalSetScreenReaderEnabled(enabled) {
const on = Boolean(enabled)
try {
if (on) window.localStorage.setItem(TERMINAL_SCREEN_READER_STORE, '1')
else window.localStorage.removeItem(TERMINAL_SCREEN_READER_STORE)
} catch {
}
return on
}
const terminalPollers = new Map()
const terminalPollState = {
installed: false,
paused: false,
slots: 0,
onVisibility: null
}
function terminalErrorText(error) {
return String(error?.message || error?.reason || '')
}
function terminalErrorHint(error) {
return String(error?.hint || '')
}
function terminalIsClosedError(error) {
return String(error?.code || '') === 'terminal-closed' || Number(error?.status) === 404
}
function terminalHintText(data) {
const value = !isEnglishUi() && typeof data?.hint === 'string' ? data.hint : data?.hintEn
return typeof value === 'string' ? value : ''
}
async function terminalFetchJson(method, path, body, options = {}) {
const controller = new AbortController()
const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : TERMINAL_REQUEST_TIMEOUT_MS
const timer = setTimeout(() => { try { controller.abort() } catch {   } }, timeoutMs)
const external = options.signal || null
const relayAbort = () => { try { controller.abort() } catch {   } }
if (external) {
if (external.aborted) relayAbort()
else external.addEventListener('abort', relayAbort, { once: true })
}
try {
const init = { method, headers: {}, signal: controller.signal }
if (body !== undefined) {
init.headers['content-type'] = 'application/json'
init.body = JSON.stringify(body)
}
const response = await fetch(apiPath(path), init)
const data = await response.json().catch(() => ({}))
if (!response.ok || (data && data.ok === false)) {
const failure = new Error(String(data?.error || data?.message || `HTTP ${response.status}`))
failure.code = String(data?.code || '')
failure.status = response.status
failure.reason = String(data?.reason || data?.error || '')
failure.hint = terminalHintText(data)
failure.retryable = data?.retryable
throw failure
}
return data || {}
} finally {
clearTimeout(timer)
if (external) external.removeEventListener('abort', relayAbort)
}
}
function terminalBytesToBase64(bytes) {
let binary = ''
const chunk = 0x8000
for (let offset = 0; offset < bytes.length; offset += chunk) {
binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(bytes.length, offset + chunk)))
}
return btoa(binary)
}
function terminalBase64ToBytes(text) {
const binary = atob(String(text || ''))
const bytes = new Uint8Array(binary.length)
for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
return bytes
}
function terminalTextBytes(text) {
const source = String(text || '')
if (typeof TextEncoder === 'function') return new TextEncoder().encode(source)
const bytes = []
for (let index = 0; index < source.length; index += 1) {
let code = source.charCodeAt(index)
if (code >= 0xd800 && code <= 0xdbff && index + 1 < source.length) {
const next = source.charCodeAt(index + 1)
if (next >= 0xdc00 && next <= 0xdfff) {
code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000
index += 1
}
}
if (code < 0x80) bytes.push(code)
else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
}
return Uint8Array.from(bytes)
}
function terminalSnapshotBase64(value) {
if (!value) return ''
if (typeof value === 'string') return value
return typeof value.base64 === 'string' ? value.base64 : ''
}
function terminalInputPrefix(text, limitBytes) {
const source = String(text || '')
if (!source) return { head: '', rest: '' }
let bytes = 0
let index = 0
for (const character of source) {
const size = terminalTextBytes(character).length
if (bytes + size > limitBytes && bytes > 0) break
bytes += size
index += character.length
}
if (index <= 0) return { head: '', rest: source }
return { head: source.slice(0, index), rest: source.slice(index) }
}
function terminalResize(sessionId, cols, rows) {
return terminalFetchJson('POST', '/ssh-remote/terminal/resize', { id: sessionId, cols, rows })
}
async function terminalSendInput(sessionId, text) {
const bytes = terminalTextBytes(text)
for (let offset = 0; offset < bytes.length; offset += TERMINAL_INPUT_CHUNK_BYTES) {
const slice = bytes.subarray(offset, Math.min(bytes.length, offset + TERMINAL_INPUT_CHUNK_BYTES))
await terminalFetchJson('POST', '/ssh-remote/terminal/input', { id: sessionId, data: terminalBytesToBase64(slice) })
}
}
function terminalColorTransparent(value) {
const text = String(value || '').trim()
if (!text || text === 'transparent') return true
return /^rgba?\([^)]*,\s*0\s*\)$/u.test(text) || /^[a-z]+\([^)]*\/\s*0\s*\)$/u.test(text)
}
const TERMINAL_FALLBACK_BACKGROUND = '#1e1e1e'
const TERMINAL_FALLBACK_FOREGROUND = 'rgb(212, 212, 212)'
function terminalToken(element, name) {
if (!element || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return ''
try {
const style = window.getComputedStyle(element)
return String((style && style.getPropertyValue(name)) || '').trim()
} catch {
return ''
}
}
function terminalResolveBackground(node) {
let element = node && node.nodeType === 1 ? node : null
while (element) {
let value = ''
try { value = window.getComputedStyle(element).backgroundColor } catch { value = '' }
if (!terminalColorTransparent(value)) return value
element = element.parentElement
}
try {
const body = window.getComputedStyle(document.body).backgroundColor
if (!terminalColorTransparent(body)) return body
} catch {
}
const token = terminalToken(node && node.nodeType === 1 ? node : null, '--dsw-alias-bg-base')
if (token) return token
return TERMINAL_FALLBACK_BACKGROUND
}
function terminalAlphaColor(color, alpha) {
const text = String(color || '').trim()
const match = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)/iu.exec(text)
if (!match) return text
return `rgba(${Number(match[1])}, ${Number(match[2])}, ${Number(match[3])}, ${alpha})`
}
function terminalThemeFromCss(container) {
let foreground = ''
if (container) {
try { foreground = window.getComputedStyle(container).color || '' } catch { foreground = '' }
}
if (!foreground || terminalColorTransparent(foreground)) {
foreground = terminalToken(container, '--dsw-alias-label-primary') || TERMINAL_FALLBACK_FOREGROUND
}
const background = terminalResolveBackground(container)
return {
...TERMINAL_ANSI_PALETTE,
background,
foreground,
cursor: foreground,
cursorAccent: background,
selectionBackground: terminalAlphaColor(foreground, 0.32),
selectionInactiveBackground: terminalAlphaColor(foreground, 0.18),
selectionForeground: background
}
}
function terminalWatchAppearance(apply) {
let frame = 0
let disposed = false
const schedule = () => {
if (disposed || frame) return
if (typeof window.requestAnimationFrame === 'function') {
frame = window.requestAnimationFrame(() => { frame = 0; if (!disposed) apply() })
} else {
frame = setTimeout(() => { frame = 0; if (!disposed) apply() }, 16)
}
}
let observer = null
if (typeof MutationObserver === 'function' && typeof document !== 'undefined') {
observer = new MutationObserver(schedule)
const attributes = ['class', 'style', 'data-theme', 'data-theme-source', 'data-ds-theme-source', 'data-ds-dark-theme', 'data-color-scheme']
try { observer.observe(document.documentElement, { attributes: true, attributeFilter: attributes }) } catch {   }
if (document.body) {
try { observer.observe(document.body, { attributes: true, attributeFilter: attributes }) } catch {   }
}
}
const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
const onMedia = () => schedule()
if (media && typeof media.addEventListener === 'function') media.addEventListener('change', onMedia)
return () => {
disposed = true
if (frame) {
if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frame)
else clearTimeout(frame)
frame = 0
}
if (observer) { try { observer.disconnect() } catch {   } }
if (media && typeof media.removeEventListener === 'function') media.removeEventListener('change', onMedia)
}
}
function terminalFontFamily(value) {
const list = String(value || '').trim()
if (!list) return TERMINAL_DEFAULT_FONT_FAMILY
const compact = list.replace(/\s+/gu, ' ')
if (compact === TERMINAL_DEFAULT_FONT_FAMILY || compact.endsWith(`, ${TERMINAL_DEFAULT_FONT_FAMILY}`)) return list
return `${list}, ${TERMINAL_DEFAULT_FONT_FAMILY}`
}
function terminalFontSettings(host) {
let fontSize = TERMINAL_DEFAULT_FONT_SIZE
let fontFamily = TERMINAL_DEFAULT_FONT_FAMILY
try {
const style = host && typeof window.getComputedStyle === 'function' ? window.getComputedStyle(host) : null
if (style) {
const size = Number.parseFloat(style.getPropertyValue('--dsh-terminal-font-size'))
if (Number.isFinite(size) && size >= TERMINAL_MIN_FONT_SIZE && size <= TERMINAL_MAX_FONT_SIZE) fontSize = Math.round(size)
fontFamily = terminalFontFamily(style.getPropertyValue('--dsh-font-family-terminal'))
}
} catch {
}
return { fontSize, fontFamily }
}
async function terminalReadClipboard() {
try {
if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
return String(await navigator.clipboard.readText())
}
} catch (error) {
console.warn('[dsh-ssh-remote] clipboard read failed', error)
}
return ''
}
async function terminalWriteClipboard(text) {
const value = String(text || '')
if (!value) return false
try {
if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
await navigator.clipboard.writeText(value)
return true
}
} catch (error) {
console.warn('[dsh-ssh-remote] clipboard write failed', error)
}
try {
if (typeof hoverWriteClipboard === 'function') {
await hoverWriteClipboard(value)
return true
}
} catch (error) {
console.warn('[dsh-ssh-remote] clipboard fallback failed', error)
}
return false
}
function terminalReplaceTabAddress(tabActions, tabId, address) {
if (!address) return false
try {
if (!tabActions || typeof tabActions.openResource !== 'function' || !tabId) return false
tabActions.openResource(String(address), { kind: TERMINAL_KIND, replaceTab: tabId })
return true
} catch (error) {
console.warn('[dsh-ssh-remote] terminal address backfill failed', error)
return false
}
}
function terminalPollerWantsForeground(poller) {
if (!poller || !poller.active) return false
return [...poller.subscribers].some((subscriber) => subscriber.visible)
}
function terminalPollerForeground(poller) {
if (!poller || terminalPollState.paused) return false
return terminalPollerWantsForeground(poller)
}
function terminalPollerStatus(poller) {
if (poller.state === 'dead') return poller.lost ? { kind: 'lost' } : { kind: 'dead', exitCode: poller.exitCode }
if (poller.state === 'closed') return { kind: 'closed' }
if (poller.reconnecting || poller.serverReconnecting) return { kind: 'reconnecting', retry: true }
if (poller.waiting) return { kind: 'queued' }
return { kind: 'live' }
}
function terminalPollerBroadcast(poller, method, ...args) {
for (const subscriber of [...poller.subscribers]) {
try {
const handler = subscriber[method]
if (typeof handler === 'function') handler(...args)
} catch (error) {
console.warn('[dsh-ssh-remote] terminal subscriber failed', error)
}
}
}
function terminalPollerNotifyStatus(poller) {
terminalPollerBroadcast(poller, 'onStatus', terminalPollerStatus(poller))
}
function terminalCancelTimer(poller) {
if (!poller || !poller.timer) return
clearTimeout(poller.timer)
poller.timer = 0
}
function terminalReleaseSlot(poller) {
if (!poller.slot) return
poller.slot = false
terminalPollState.slots = Math.max(0, terminalPollState.slots - 1)
}
function terminalWakeWaiting() {
if (terminalPollState.paused) return
while (terminalPollState.slots < TERMINAL_POLL_LIMIT) {
const candidates = [...terminalPollers.values()].filter((poller) => poller.waiting
&& poller.active
&& poller.state === 'live'
&& terminalPollerForeground(poller))
if (candidates.length === 0) return
candidates.sort((left, right) => right.activeAt - left.activeAt)
let acquired = false
for (const poller of candidates) {
poller.waiting = false
const slots = terminalPollState.slots
terminalKick(poller)
if (terminalPollState.slots > slots) {
acquired = true
break
}
}
if (!acquired) return
}
}
function terminalInstallPolling() {
if (terminalPollState.installed) return
terminalPollState.installed = true
terminalPollState.paused = typeof document !== 'undefined' && document.visibilityState === 'hidden'
terminalPollState.onVisibility = () => terminalApplyPageVisibility()
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', terminalPollState.onVisibility)
}
function terminalMaybeUninstallPolling() {
if ([...terminalPollers.values()].some((poller) => poller.active)) return
if (!terminalPollState.installed) return
terminalPollState.installed = false
if (terminalPollState.onVisibility && typeof document !== 'undefined') {
document.removeEventListener('visibilitychange', terminalPollState.onVisibility)
}
terminalPollState.onVisibility = null
terminalPollState.paused = false
terminalPollState.slots = 0
}
function terminalApplyPageVisibility() {
const hidden = typeof document !== 'undefined' && (document.visibilityState === 'hidden' || document.hidden === true)
terminalPollState.paused = Boolean(hidden)
if (hidden) {
for (const poller of terminalPollers.values()) {
if (!poller.active) continue
poller.pausedForeground = terminalPollerWantsForeground(poller)
terminalCancelTimer(poller)
poller.waiting = false
if (poller.inFlight) { try { poller.inFlight.abort() } catch {   } }
}
return
}
for (const poller of terminalPollers.values()) {
if (!poller.active || poller.state !== 'live') continue
if (poller.pausedForeground) poller.reconcilePending = true
poller.pausedForeground = false
terminalKick(poller)
}
}
function terminalCreatePoller(sessionId, cursor, state, title) {
const poller = {
sessionId,
cursor: Math.max(0, Number(cursor) || 0),
state: state === 'dead' || state === 'closed' ? state : 'live',
exitCode: null,
title: String(title || ''),
subscribers: new Set(),
active: false,
disposed: false,
slot: false,
waiting: false,
inFlight: null,
timer: 0,
attempts: 0,
reconnecting: false,
serverReconnecting: false,
lost: false,
reconcilePending: false,
reconciling: false,
pausedForeground: false,
activeAt: Date.now()
}
terminalPollers.set(sessionId, poller)
return poller
}
function terminalAttachPoller(options) {
const sessionId = String(options.sessionId || '')
const delegate = options.delegate
if (!sessionId || !delegate) return () => {}
let poller = terminalPollers.get(sessionId)
const first = !poller
if (!poller) {
poller = terminalCreatePoller(sessionId, options.cursor, options.state, options.title)
} else {
if (poller.inFlight) { try { poller.inFlight.abort() } catch {   } }
poller.cursor = Math.max(0, Number(options.cursor) || 0)
poller.state = options.state === 'dead' || options.state === 'closed' ? options.state : 'live'
poller.exitCode = null
poller.attempts = 0
poller.reconnecting = false
poller.serverReconnecting = false
poller.lost = false
poller.disposed = false
poller.reconcilePending = false
}
if (options.title) poller.title = String(options.title)
delegate.visible = Boolean(delegate.visible)
delegate.poller = poller
poller.subscribers.add(delegate)
poller.active = true
poller.activeAt = Date.now()
terminalInstallPolling()
terminalPollerNotifyStatus(poller)
if (poller.state !== 'live') return () => terminalDetachPoller(delegate)
if (first) poller.activeAt = Date.now()
terminalKick(poller)
return () => terminalDetachPoller(delegate)
}
function terminalDetachPoller(delegate) {
const poller = delegate?.poller
if (!poller) return
delegate.poller = null
poller.subscribers.delete(delegate)
poller.active = poller.subscribers.size > 0
if (poller.active) return
if (poller.inFlight) { try { poller.inFlight.abort() } catch {   } }
if (poller.slot) terminalReleaseSlot(poller)
terminalCancelTimer(poller)
poller.waiting = false
terminalPollers.delete(poller.sessionId)
terminalMaybeUninstallPolling()
terminalWakeWaiting()
}
function terminalSetPollerVisible(delegate, visible) {
const poller = delegate?.poller
if (!poller || poller.state !== 'live') return
const next = Boolean(visible)
if (delegate.visible === next) return
delegate.visible = next
poller.activeAt = Date.now()
if (next) {
terminalCancelTimer(poller)
terminalKick(poller)
return
}
if (terminalPollerForeground(poller)) return
terminalCancelTimer(poller)
if (poller.inFlight) { try { poller.inFlight.abort() } catch {   } }
}
function terminalRetryNow(delegate) {
const poller = delegate?.poller
if (!poller) return
terminalCancelTimer(poller)
poller.attempts = 0
poller.reconcilePending = true
terminalKick(poller)
}
function terminalForgetSession(sessionId) {
const poller = terminalPollers.get(String(sessionId || ''))
if (!poller) return
poller.disposed = true
poller.active = false
terminalCancelTimer(poller)
if (poller.inFlight) { try { poller.inFlight.abort() } catch {   } }
if (poller.slot) terminalReleaseSlot(poller)
poller.subscribers.clear()
terminalPollers.delete(poller.sessionId)
terminalMaybeUninstallPolling()
terminalWakeWaiting()
}
function terminalKick(poller) {
if (!poller || poller.disposed || !poller.active || poller.state !== 'live') return
if (terminalPollState.paused) return
if (poller.inFlight || poller.timer || poller.reconciling) return
if (poller.reconcilePending) {
poller.reconcilePending = false
void terminalReconcile(poller)
return
}
if (terminalPollerForeground(poller)) {
if (terminalPollState.slots >= TERMINAL_POLL_LIMIT) {
if (!poller.waiting) {
poller.waiting = true
terminalPollerNotifyStatus(poller)
}
return
}
if (poller.waiting) {
poller.waiting = false
terminalPollerNotifyStatus(poller)
}
terminalPollState.slots += 1
poller.slot = true
void terminalRead(poller, TERMINAL_LONG_WAIT_MS)
return
}
poller.timer = setTimeout(() => {
poller.timer = 0
if (!poller.active || poller.state !== 'live' || terminalPollState.paused) return
if (terminalPollerForeground(poller)) {
terminalKick(poller)
return
}
void terminalRead(poller, TERMINAL_SHORT_WAIT_MS)
}, TERMINAL_SHORT_POLL_GAP_MS)
}
async function terminalRead(poller, waitMs) {
if (poller.disposed || !poller.active) {
terminalReleaseSlot(poller)
return
}
const controller = new AbortController()
poller.inFlight = controller
poller.activeAt = Date.now()
let packet = null
let failure = null
try {
const path = `/ssh-remote/terminal/read?id=${encodeURIComponent(poller.sessionId)}&cursor=${poller.cursor}&waitMs=${waitMs}`
packet = await terminalFetchJson('GET', path, undefined, {
signal: controller.signal,
timeoutMs: waitMs + TERMINAL_READ_TIMEOUT_SLACK_MS
})
} catch (error) {
failure = error
}
if (poller.inFlight === controller) poller.inFlight = null
terminalReleaseSlot(poller)
terminalWakeWaiting()
if (poller.disposed || !poller.active) return
if (failure) {
if (failure.name === 'AbortError' && (terminalPollState.paused || !terminalPollerForeground(poller))) {
terminalKick(poller)
return
}
terminalReadFailed(poller, failure)
return
}
if (controller.signal.aborted) {
terminalKick(poller)
return
}
if (poller.reconnecting) {
poller.reconnecting = false
poller.attempts = 0
poller.reconcilePending = true
terminalKick(poller)
return
}
terminalApplyRead(poller, packet)
if (poller.state === 'live' && !poller.disposed && poller.active) terminalKick(poller)
}
function terminalReadFailed(poller, failure) {
if (terminalIsClosedError(failure)) {
terminalPollerSetState(poller, 'closed')
return
}
poller.reconnecting = true
poller.attempts += 1
terminalPollerNotifyStatus(poller)
const delay = TERMINAL_RECONNECT_DELAYS[Math.min(poller.attempts - 1, TERMINAL_RECONNECT_DELAYS.length - 1)]
terminalCancelTimer(poller)
poller.timer = setTimeout(() => {
poller.timer = 0
terminalKick(poller)
}, delay)
}
function terminalApplyRead(poller, packet) {
if (!packet || typeof packet !== 'object') return
const title = typeof packet.title === 'string' ? packet.title : ''
if (title && title !== poller.title) {
poller.title = title
terminalPollerBroadcast(poller, 'onTitle', title)
}
if (packet.reset && typeof packet.reset === 'object') {
const next = Number(packet.reset.cursor)
if (Number.isFinite(next) && next >= 0) poller.cursor = next
terminalPollerBroadcast(poller, 'onReset', terminalSnapshotBase64(packet.reset), poller.cursor)
} else {
const next = Number(packet.cursor)
if (Number.isFinite(next) && next >= 0) poller.cursor = next
const chunks = Array.isArray(packet.data) ? packet.data : []
for (const chunk of chunks) {
if (typeof chunk === 'string' && chunk) terminalPollerBroadcast(poller, 'onData', chunk)
}
}
const state = String(packet.state || 'live')
if (state !== 'live') {
terminalPollerSetState(poller, state, packet.exitCode)
return
}
const serverReconnecting = packet.reconnecting === true
if (serverReconnecting !== poller.serverReconnecting) {
poller.serverReconnecting = serverReconnecting
terminalPollerNotifyStatus(poller)
}
}
function terminalPollerSetState(poller, state, exitCode) {
const wasReconnecting = poller.serverReconnecting === true
poller.state = state === 'dead' ? 'dead' : 'closed'
poller.serverReconnecting = false
const code = Number(exitCode)
poller.exitCode = Number.isFinite(code) ? code : null
poller.lost = poller.state === 'dead' && poller.exitCode === null && wasReconnecting
terminalCancelTimer(poller)
if (poller.inFlight) { try { poller.inFlight.abort() } catch {   } }
poller.waiting = false
terminalPollerNotifyStatus(poller)
if (!poller.active) terminalPollers.delete(poller.sessionId)
}
async function terminalReconcile(poller) {
if (poller.disposed || !poller.active || poller.state !== 'live' || poller.reconciling) return
poller.reconciling = true
let data = null
let failure = null
try {
data = await terminalFetchJson('GET', `/ssh-remote/terminal/snapshot?id=${encodeURIComponent(poller.sessionId)}`, undefined, {
timeoutMs: TERMINAL_REQUEST_TIMEOUT_MS
})
} catch (error) {
failure = error
}
poller.reconciling = false
if (poller.disposed || !poller.active) return
if (failure) {
if (terminalIsClosedError(failure)) {
terminalPollerSetState(poller, 'closed')
return
}
poller.reconnecting = true
poller.attempts += 1
terminalPollerNotifyStatus(poller)
const delay = TERMINAL_RECONNECT_DELAYS[Math.min(poller.attempts - 1, TERMINAL_RECONNECT_DELAYS.length - 1)]
terminalCancelTimer(poller)
poller.timer = setTimeout(() => {
poller.timer = 0
poller.reconcilePending = true
terminalKick(poller)
}, delay)
return
}
poller.reconnecting = false
poller.attempts = 0
poller.activeAt = Date.now()
const next = Number(data.cursor)
if (Number.isFinite(next) && next >= 0) poller.cursor = next
const title = typeof data.title === 'string' ? data.title : ''
if (title && title !== poller.title) {
poller.title = title
terminalPollerBroadcast(poller, 'onTitle', title)
}
terminalPollerBroadcast(poller, 'onReset', terminalSnapshotBase64(data.snapshot), poller.cursor)
const state = String(data.state || 'live')
if (state !== 'live') {
terminalPollerSetState(poller, state)
return
}
const serverReconnecting = data.reconnecting === true
if (serverReconnecting !== poller.serverReconnecting) {
poller.serverReconnecting = serverReconnecting
terminalPollerNotifyStatus(poller)
}
terminalPollerNotifyStatus(poller)
terminalKick(poller)
}
function terminalStatusText(status) {
const kind = String(status?.kind || '')
if (kind === 'dead') {
return status?.exitCode === null || status?.exitCode === undefined
? t('terminal.deadUnknown')
: t('terminal.dead', { code: status.exitCode })
}
if (kind === 'closed') return t('terminal.closed')
if (kind === 'lost') return t('terminal.lost')
if (kind === 'reconnecting' || kind === 'restoring') return t('terminal.reconnecting')
if (kind === 'engine') return t('terminal.engineLoading')
if (kind === 'engineFailed') return t('terminal.engineFailed')
if (kind === 'queued') return t('terminal.waiting')
if (kind === 'limit') return t('terminal.limit')
if (kind === 'offline') return t('terminal.offline')
if (kind === 'failed') return t('terminal.openFailed')
if (kind === 'invalid') return t('terminal.invalidAddress')
return t('terminal.connecting')
}
function terminalStatusDetail(status) {
const parts = []
const hint = String(status?.hint || '').trim()
const detail = String(status?.detail || '').trim()
if (hint) parts.push(hint)
if (detail && detail !== hint) parts.push(detail)
return parts.join(' · ')
}
function terminalContextMenuItems(hasSelection) {
return [
{ id: 'copy', label: t('terminal.copy'), disabled: !hasSelection },
{ id: 'paste', label: t('terminal.paste') },
{ id: 'clear', label: t('terminal.clear') },
{
id: 'screenReader',
label: terminalScreenReaderEnabled() ? t('terminal.screenReaderOff') : t('terminal.screenReaderOn')
}
]
}
function TerminalContextMenu(props) {
const point = props.point
const items = terminalContextMenuItems(Boolean(props.hasSelection))
const labelOf = (id) => {
const item = items.find((row) => row.id === id)
return item ? item.label : ''
}
const select = (id) => {
props.onClose()
props.onSelect(id)
}
if (DshUI && typeof DshUI.Menu === 'function') {
return h(DshUI.Menu, {
open: true,
anchor: null,
portal: true,
autoFocus: true,
contextual: true,
anchorPoint: { x: point.x, y: point.y },
items,
onClose: props.onClose,
onSelect: select
})
}
return h('div', {
className: 'sshR-menu sshR-terminal-menu',
role: 'menu',
style: { left: `${point.x}px`, top: `${point.y}px` }
}, items.map((item) => h('button', {
key: item.id,
type: 'button',
role: 'menuitem',
className: 'sshR-menu-item',
disabled: Boolean(item.disabled),
onClick: () => select(item.id)
}, labelOf(item.id))))
}
function terminalEngineWatch(options) {
const { load, subscribe, timeoutMs, onReady, onFailed } = options
let timer = 0
let unsubscribe = null
let ready = false
let reported = false
const stopTimer = () => {
if (!timer) return
clearTimeout(timer)
timer = 0
}
const dropSubscription = () => {
const drop = unsubscribe
unsubscribe = null
if (typeof drop !== 'function') return
try { drop() } catch {   }
}
const land = () => {
if (ready) return
ready = true
stopTimer()
dropSubscription()
onReady()
}
const fail = (error) => {
if (ready || reported) return
reported = true
stopTimer()
onFailed(error)
}
unsubscribe = subscribe(land)
timer = setTimeout(() => {
timer = 0
fail(new Error(`terminal engine chunk load timed out after ${timeoutMs} ms`))
}, timeoutMs)
try {
load().then(land, fail)
} catch (error) {
fail(error)
}
return () => {
ready = true
stopTimer()
dropSubscription()
}
}
function TerminalView(props) {
const address = typeof props?.address === 'string' ? props.address : ''
const visible = props?.visible !== false
const visibleRef = useRef(visible)
visibleRef.current = visible
const hostRef = useRef(null)
const runtimeRef = useRef({ term: null, fit: null, delegate: null, reopen: null, retry: null, restoreFocus: null, tabId: '', tabActions: null })
runtimeRef.current.tabId = String(props?.tabId || '')
runtimeRef.current.tabActions = props?.tabActions || null
const [status, setStatus] = useState({ kind: 'connecting' })
const [menu, setMenu] = useState(null)
const [engineEpoch, setEngineEpoch] = useState(0)
useEffect(() => {
const host = hostRef.current
if (!host) return undefined
const coords = parseTerminalAddress(address)
let alive = true
let term = null
let fitAddon = null
let resizeObserver = null
let sessionId = ''
let sessionState = 'live'
let sentCols = 0
let sentRows = 0
let inputBuffer = ''
let inputTimer = 0
let inputSending = false
let inputRetryTimer = 0
let fitTimer = 0
let detach = null
let delegate = null
const pending = new AbortController()
const timers = new Set()
const later = (callback, delay) => {
const id = setTimeout(() => {
timers.delete(id)
if (alive) callback()
}, delay)
timers.add(id)
return id
}
const setLiveStatus = (next) => { if (alive) setStatus(next) }
const engine = terminalVendorReady()
if (!engine) {
setStatus({ kind: 'engine' })
let cancelled = false
const stopEngineWatch = terminalEngineWatch({
load: loadTerminalVendor,
subscribe: onTerminalVendorReady,
timeoutMs: TERMINAL_ENGINE_LOAD_TIMEOUT_MS,
onReady: () => {
if (cancelled || !alive) return
setEngineEpoch((value) => value + 1)
},
onFailed: (error) => {
if (cancelled || !alive) return
console.warn('[dsh-ssh-remote] terminal engine failed to load', error)
setLiveStatus({ kind: 'engineFailed', detail: terminalErrorText(error), hint: t('terminal.engineHint') })
}
})
runtimeRef.current.retry = () => {
if (cancelled) return
terminalVendorRetryLoad()
setEngineEpoch((value) => value + 1)
}
return () => {
cancelled = true
alive = false
stopEngineWatch()
runtimeRef.current.retry = null
}
}
const currentGeometry = () => ({
cols: Math.max(2, Number(term?.cols) || 0),
rows: Math.max(2, Number(term?.rows) || 0)
})
const measure = () => {
if (!alive || !term || !fitAddon || !host.isConnected) return
if (host.clientWidth < 2 || host.clientHeight < 2) return
try { fitAddon.fit() } catch {   }
}
const scheduleFit = () => {
if (!alive) return
if (fitTimer) clearTimeout(fitTimer)
fitTimer = setTimeout(() => { fitTimer = 0; if (alive) measure() }, TERMINAL_FIT_DEBOUNCE_MS)
}
const sendResize = () => {
if (!alive || !term || !sessionId || sessionState !== 'live') return
const geometry = currentGeometry()
if (geometry.cols === sentCols && geometry.rows === sentRows) return
sentCols = geometry.cols
sentRows = geometry.rows
void terminalResize(sessionId, geometry.cols, geometry.rows)
.catch((error) => console.warn('[dsh-ssh-remote] terminal resize failed', error))
}
const writeSnapshot = (base64) => {
if (!term || !base64) return
try { term.write(terminalBase64ToBytes(base64)) } catch (error) {
console.warn('[dsh-ssh-remote] terminal snapshot write failed', error)
}
}
const cancelInputRetry = () => {
if (!inputRetryTimer) return
clearTimeout(inputRetryTimer)
timers.delete(inputRetryTimer)
inputRetryTimer = 0
}
const pumpInput = () => {
if (inputTimer) { clearTimeout(inputTimer); inputTimer = 0 }
if (!alive || inputSending) return
if (!inputBuffer || !sessionId || sessionState !== 'live') return
const text = terminalTextBytes(inputBuffer).length <= TERMINAL_INPUT_CHUNK_BYTES
? inputBuffer
: terminalInputPrefix(inputBuffer, TERMINAL_INPUT_CHUNK_BYTES).head
if (!text) return
inputBuffer = inputBuffer.slice(text.length)
inputSending = true
void terminalSendInput(sessionId, text)
.then(() => {
inputSending = false
if (!alive) return
if (inputBuffer) { pumpInput(); return }
cancelInputRetry()
})
.catch((error) => {
inputSending = false
if (!alive) return
inputBuffer = text + inputBuffer
if (inputBuffer.length > TERMINAL_INPUT_BACKLOG_LIMIT) {
inputBuffer = inputBuffer.slice(-TERMINAL_INPUT_BACKLOG_LIMIT)
}
if (terminalIsClosedError(error)) return
console.warn('[dsh-ssh-remote] terminal input failed', error)
if (inputRetryTimer) return
inputRetryTimer = later(() => { inputRetryTimer = 0; pumpInput() }, TERMINAL_INPUT_RETRY_MS)
})
}
const scheduleInput = (text) => {
if (!text) return
inputBuffer += text
if (inputBuffer.length > TERMINAL_INPUT_BACKLOG_LIMIT) {
inputBuffer = inputBuffer.slice(-TERMINAL_INPUT_BACKLOG_LIMIT)
}
if (inputTimer) return
inputTimer = setTimeout(() => { inputTimer = 0; pumpInput() }, TERMINAL_INPUT_BATCH_MS)
}
const attachSession = (id, cursor, state) => {
sessionId = id
sessionState = state === 'dead' || state === 'closed' ? state : 'live'
if (detach) { detach(); detach = null }
delegate = {
visible: visibleRef.current,
onData: (base64) => writeSnapshot(base64),
onReset: (base64) => {
if (!alive || !term) return
try { term.reset() } catch {   }
writeSnapshot(base64)
},
onStatus: (next) => {
if (!alive) return
const kind = String(next?.kind || '')
if (kind === 'dead' || kind === 'closed') sessionState = kind
else if (kind === 'lost') sessionState = 'dead'
else if (kind === 'live') sessionState = 'live'
setStatus(kind === 'live' ? { kind: 'live' } : { ...next })
},
onTitle: (text) => { if (text) terminalRememberTitle(id, text) }
}
detach = terminalAttachPoller({ sessionId: id, cursor, state: sessionState, title: '' , delegate })
runtimeRef.current.delegate = delegate
runtimeRef.current.retry = () => terminalRetryNow(delegate)
if (visibleRef.current) runtimeRef.current.restoreFocus?.()
}
const restoreSession = async (id) => {
setLiveStatus({ kind: 'connecting' })
try {
const data = await terminalFetchJson('GET', `/ssh-remote/terminal/snapshot?id=${encodeURIComponent(id)}`, undefined, {
signal: pending.signal,
timeoutMs: TERMINAL_REQUEST_TIMEOUT_MS
})
if (!alive) return
sessionId = id
sessionState = data.state === 'dead' || data.state === 'closed' ? data.state : 'live'
if (term) { try { term.reset() } catch {   } }
writeSnapshot(terminalSnapshotBase64(data.snapshot))
terminalRememberSessionAddress(coords, id, data.title)
if (data.title) terminalRememberTitle(id, data.title)
attachSession(id, Number(data.cursor) || 0, sessionState)
} catch (error) {
if (!alive || pending.signal.aborted) return
if (terminalIsClosedError(error)) {
terminalPurgeSessionAddress(coords)
sessionState = 'closed'
setLiveStatus({ kind: 'closed' })
return
}
setLiveStatus({ kind: 'reconnecting', detail: terminalErrorText(error), hint: terminalErrorHint(error), retry: true })
runtimeRef.current.retry = () => { if (alive) void restoreSession(id) }
}
}
const createSession = async () => {
setLiveStatus({ kind: 'connecting' })
measure()
const geometry = currentGeometry()
try {
const data = await terminalFetchJson('POST', '/ssh-remote/terminal/open', {
hostId: coords.hostId,
cwd: coords.cwd,
cols: geometry.cols,
rows: geometry.rows
}, { signal: pending.signal, timeoutMs: 30000 })
if (!alive) return
const id = String(data.id || '')
if (!id) throw Object.assign(new Error('terminal open returned no id'), { code: 'terminal-open-failed' })
sessionId = id
sessionState = data.state === 'dead' || data.state === 'closed' ? data.state : 'live'
const cols = Number(data.cols)
const rows = Number(data.rows)
if (Number.isFinite(cols) && cols >= 2) sentCols = cols
if (Number.isFinite(rows) && rows >= 2) sentRows = rows
if (term) { try { term.reset() } catch {   } }
writeSnapshot(terminalSnapshotBase64(data.snapshot))
terminalRememberSessionAddress(coords, id, data.title)
if (data.title) terminalRememberTitle(id, data.title)
attachSession(id, Number(data.cursor) || 0, sessionState)
const backfill = terminalAddress(coords.hostId, id, coords.cwd)
later(() => {
if (!alive || !sessionId) return
terminalReplaceTabAddress(runtimeRef.current.tabActions, runtimeRef.current.tabId, backfill)
}, 0)
} catch (error) {
if (!alive || pending.signal.aborted) return
if (terminalIsClosedError(error)) { setLiveStatus({ kind: 'closed' }); return }
const code = String(error?.code || '')
const kind = code === 'terminal-limit' ? 'limit' : code === 'terminal-offline' ? 'offline' : 'failed'
setLiveStatus({
kind,
detail: terminalErrorText(error),
hint: terminalErrorHint(error),
retry: kind !== 'limit'
})
}
}
runtimeRef.current.reopen = () => {
if (!alive) return
if (detach) { detach(); detach = null }
sessionId = ''
sessionState = 'live'
sentCols = 0
sentRows = 0
inputBuffer = ''
if (inputTimer) { clearTimeout(inputTimer); inputTimer = 0 }
if (term) { try { term.reset() } catch {   } }
void createSession()
}
const { XTerm, FitAddon } = engine
const settings = terminalFontSettings(host)
term = new XTerm({
cursorBlink: true,
fontSize: settings.fontSize,
fontFamily: settings.fontFamily,
minimumContrastRatio: 4.5,
scrollback: 5000,
allowProposedApi: false,
screenReaderMode: terminalScreenReaderEnabled(),
theme: terminalThemeFromCss(host)
})
fitAddon = new FitAddon()
term.loadAddon(fitAddon)
try { term.open(host) } catch (error) {
console.warn('[dsh-ssh-remote] terminal open failed', error)
}
runtimeRef.current.term = term
runtimeRef.current.fit = fitAddon
const resizeSubscription = term.onResize(() => sendResize())
const dataSubscription = term.onData((data) => scheduleInput(data))
runtimeRef.current.restoreFocus = () => {
if (!alive || !term || !term.textarea || !visibleRef.current) return
try { term.focus() } catch {   }
}
const onFocusIn = (event) => {
if (!alive || !term) return
if (event.target === term.textarea) return
const selection = term.getSelection()
if (selection) return
runtimeRef.current.restoreFocus()
}
host.addEventListener('focusin', onFocusIn)
term.attachCustomKeyEventHandler((event) => {
if (event.type !== 'keydown') return true
if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return true
const key = String(event.key || '').toLowerCase()
if (key === 'c') {
const selection = term ? term.getSelection() : ''
if (!selection) return true
event.preventDefault()
void terminalWriteClipboard(selection)
return false
}
if (key === 'v') {
event.preventDefault()
void terminalReadClipboard().then((text) => {
if (!text || !alive || !term) return
try { term.paste(text) } catch {   }
try { term.focus() } catch {   }
})
return false
}
return true
})
measure()
if (typeof ResizeObserver === 'function') {
resizeObserver = new ResizeObserver(() => scheduleFit())
try { resizeObserver.observe(host) } catch {   }
}
let applyFrame = 0
const stopAppearance = terminalWatchAppearance(() => {
if (!alive || !term) return
const next = terminalFontSettings(host)
let changed = false
if (term.options.fontSize !== next.fontSize) {
try { term.options.fontSize = next.fontSize } catch {   }
changed = true
}
if (term.options.fontFamily !== next.fontFamily) {
try { term.options.fontFamily = next.fontFamily } catch {   }
changed = true
}
try { term.options.theme = terminalThemeFromCss(host) } catch {   }
if (changed) measure()
else if (!applyFrame) applyFrame = window.requestAnimationFrame(() => { applyFrame = 0; measure() })
})
const onContextMenu = (event) => {
event.preventDefault()
event.stopPropagation()
if (!term) return
setMenu({
x: Math.max(4, Math.min(event.clientX, Math.max(4, window.innerWidth - 180))),
y: Math.max(4, Math.min(event.clientY, Math.max(4, window.innerHeight - 132))),
hasSelection: Boolean(term.getSelection())
})
}
host.addEventListener('contextmenu', onContextMenu)
if (!coords || !coords.hostId || !coords.cwd) {
setLiveStatus({ kind: 'invalid' })
} else {
const hint = terminalRecallSessionAddress(coords)
const candidate = String(coords.sessionId || hint?.sessionId || '')
if (candidate) void restoreSession(candidate)
else void createSession()
}
return () => {
alive = false
try { pending.abort() } catch {   }
const rest = inputBuffer
inputBuffer = ''
inputSending = false
inputRetryTimer = 0
if (inputTimer) { clearTimeout(inputTimer); inputTimer = 0 }
if (rest && sessionId) {
void terminalSendInput(sessionId, rest).catch(() => {})
}
for (const id of [...timers]) clearTimeout(id)
timers.clear()
if (fitTimer) { clearTimeout(fitTimer); fitTimer = 0 }
if (applyFrame && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(applyFrame)
if (resizeObserver) { try { resizeObserver.disconnect() } catch {   } }
try { stopAppearance() } catch {   }
host.removeEventListener('contextmenu', onContextMenu)
host.removeEventListener('focusin', onFocusIn)
if (detach) { try { detach() } catch {   } }
detach = null
delegate = null
runtimeRef.current.term = null
runtimeRef.current.fit = null
runtimeRef.current.delegate = null
runtimeRef.current.reopen = null
runtimeRef.current.retry = null
runtimeRef.current.restoreFocus = null
try { resizeSubscription?.dispose?.() } catch {   }
try { dataSubscription?.dispose?.() } catch {   }
if (term) { try { term.dispose() } catch {   } }
term = null
}
}, [address, engineEpoch])
useEffect(() => {
const delegate = runtimeRef.current.delegate
if (!delegate) return
terminalSetPollerVisible(delegate, visible)
if (visible) {
try { runtimeRef.current.fit?.fit() } catch {   }
runtimeRef.current.restoreFocus?.()
}
}, [visible])
useEffect(() => {
if (!menu) return undefined
const dismiss = () => setMenu(null)
const onPointer = (event) => {
const target = event.target
if (target instanceof Element && target.closest('.sshR-terminal-menu, [role="menu"], [data-menu-overlay]')) return
dismiss()
}
const onKey = (event) => { if (event.key === 'Escape') dismiss() }
document.addEventListener('pointerdown', onPointer, true)
document.addEventListener('keydown', onKey, true)
window.addEventListener('blur', dismiss)
return () => {
document.removeEventListener('pointerdown', onPointer, true)
document.removeEventListener('keydown', onKey, true)
window.removeEventListener('blur', dismiss)
}
}, [menu])
const statusKind = String(status.kind || 'connecting')
const showStatus = statusKind !== 'live'
const statusText = terminalStatusText(status)
const detail = terminalStatusDetail(status)
const statusLine = detail ? `${statusText} · ${detail}` : statusText
const actions = []
const addAction = (label, handler) => {
actions.push(h('button', {
key: label,
type: 'button',
className: 'sshR-btn small ghost',
onClick: handler
}, label))
}
if (statusKind === 'dead' || statusKind === 'closed' || statusKind === 'lost') {
addAction(t('terminal.reopen'), () => runtimeRef.current.reopen?.())
} else if (statusKind === 'reconnecting' || statusKind === 'engineFailed') {
addAction(t('terminal.retryNow'), () => runtimeRef.current.retry?.())
} else if (statusKind === 'offline' || statusKind === 'failed') {
if (status.retry !== false) addAction(t('terminal.reopen'), () => runtimeRef.current.reopen?.())
}
const onMenuSelect = (id) => {
const target = runtimeRef.current.term
if (!target) return
if (id === 'copy') {
const selection = target.getSelection()
if (selection) void terminalWriteClipboard(selection)
return
}
if (id === 'paste') {
void terminalReadClipboard().then((text) => {
if (!text || !runtimeRef.current.term) return
try { runtimeRef.current.term.paste(text) } catch {   }
try { runtimeRef.current.term.focus() } catch {   }
})
return
}
if (id === 'clear') {
try { target.clear() } catch {   }
return
}
if (id === 'screenReader') {
const enabled = terminalSetScreenReaderEnabled(!terminalScreenReaderEnabled())
try { target.options.screenReaderMode = enabled } catch {   }
}
}
return h('div', { className: 'sshR-terminal', 'data-dsh-ssh-terminal': address },
h('div', { className: 'sshR-terminal-body', ref: hostRef }),
showStatus
? h('div', { className: 'sshR-terminal-status', role: 'status' },
h('span', { className: 'sshR-terminal-status-text', title: statusLine }, statusLine),
actions.length ? h('span', { className: 'sshR-terminal-status-actions' }, actions) : null
)
: null,
menu
? h(TerminalContextMenu, {
point: { x: menu.x, y: menu.y },
hasSelection: menu.hasSelection,
onSelect: onMenuSelect,
onClose: () => setMenu(null)
})
: null
)
}
function CreateProjectDialog({
onClose,
onCreated,
onLocalCreate,
openNativeWorkspace,
localAvailable = false,
defaultDeviceId = 'local',
initialHosts = null
}) {
const [allHosts, setHosts] = useState(initialHosts || [])
useBackendPlatform()
const hosts = useMemo(() => visibleHosts(allHosts), [allHosts])
const [workspaces, setWorkspaces] = useState([])
const [settings, setSettings] = useState(null)
const [name, setName] = useState('')
const [deviceId, setDeviceId] = useState(defaultDeviceId || 'local')
const [roots, setRoots] = useState([])
const [menuOpen, setMenuOpen] = useState(false)
const [browseOpen, setBrowseOpen] = useState(false)
const [localBrowseOpen, setLocalBrowseOpen] = useState(false)
const [localPath, setLocalPath] = useState('')
const [browsePath, setBrowsePath] = useState('~')
const [dirReady, setDirReady] = useState(false)
const [showExisting, setShowExisting] = useState(false)
const [addOpen, setAddOpen] = useState(false)
const [trustOpen, setTrustOpen] = useState(false)
const [switchConfirm, setSwitchConfirm] = useState(null)
const [busy, setBusy] = useState(false)
const [connecting, setConnecting] = useState(false)
const [error, setError] = useState('')
const [jobId, setJobId] = useState('')
const menuRef = useRef(null)
const deviceButtonRef = useRef(null)
const mounted = useRef(true)
const dialogRef = useSshModalA11y(true)
useEffect(() => () => { mounted.current = false }, [])
useEffect(() => setDialogOpener(() => setAddOpen(true)), [])
const load = useCallback(async (selectId) => {
try {
const [hostData, workspaceData, settingsData] = await Promise.all([
api('GET', '/ssh-remote/hosts'),
api('GET', '/ssh-remote/workspaces?refresh=0'),
api('GET', '/ssh-remote/settings').catch(() => ({ settings: null }))
])
if (!mounted.current) return
const list = hostData.hosts || []
setHosts(list)
setWorkspaces(workspaceData.workspaces || [])
setSettings(settingsData.settings || null)
const pickable = visibleHosts(list)
const preferred = String(settingsData.settings?.defaultHostId || '')
if (selectId) setDeviceId(selectId)
else if (deviceId === 'local' && pickable.some((row) => row.id === preferred)) setDeviceId(preferred)
else if (pickable.length > 0 && !localAvailable && (deviceId === 'local' || !pickable.some((row) => row.id === deviceId))) setDeviceId(pickable[0].id)
else if (deviceId !== 'local' && !pickable.some((row) => row.id === deviceId)) setDeviceId(localAvailable ? 'local' : (pickable[0]?.id || 'local'))
} catch (err) {
if (mounted.current) setError(errorMessage(err))
}
}, [deviceId])
useEffect(() => { void load() }, [])
useEffect(() => {
if (!menuOpen) return undefined
const onPointerDown = (event) => {
if (event.target instanceof Element && event.target.closest('[data-rem-popover="true"]')) return
if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
}
document.addEventListener('mousedown', onPointerDown)
return () => document.removeEventListener('mousedown', onPointerDown)
}, [menuOpen])
useEffect(() => {
const onKey = (event) => {
if (event.key !== 'Escape') return
if (sshDialogStack.length > 0) return
if (addOpen) return
if (switchConfirm) { setSwitchConfirm(null); return }
if (trustOpen) { setTrustOpen(false); return }
if (menuOpen) { setMenuOpen(false); return }
if (busy || connecting) return
onClose?.()
}
window.addEventListener('keydown', onKey)
return () => window.removeEventListener('keydown', onKey)
}, [addOpen, switchConfirm, trustOpen, menuOpen, busy, connecting, onClose])
const host = hosts.find((row) => row.id === deviceId) || null
const isLocal = deviceId === 'local' || !host
const statusOf = (row) => {
if (!row) return 'offline'
const rows = workspaces.filter((item) => item.hostId === row.id)
if (rows.some((item) => item.status?.state === 'running')) return 'online'
if (row.connectionStatus === 'connecting' || rows.some((item) => item.status?.state === 'starting')) return 'connecting'
if (row.connectionStatus === 'failed' || rows.some((item) => item.status?.state === 'error' || item.status?.state === 'unreachable')) return 'failed'
if (row.connectionStatus === 'pending') return 'pending'
return 'offline'
}
const hostStatus = host ? statusOf(host) : 'offline'
const existing = host ? workspaces.filter((row) => row.hostId === host.id) : []
const applyDevice = (nextId) => {
setRoots([])
setShowExisting(false)
setError('')
setDeviceId(nextId)
}
const chooseDevice = (nextId) => {
setMenuOpen(false)
if (nextId === deviceId) return
if (roots.length > 0) {
setSwitchConfirm(nextId)
return
}
applyDevice(nextId)
}
const pickLocal = async () => {
if (!localAvailable) return
setBusy(true); setError('')
try {
const native = await pickNativeLocalDirectory()
if (native.kind === 'picked') {
setRoots([native.path])
setShowExisting(false)
return
}
if (native.kind === 'cancelled') return
const data = await api('POST', '/ssh-remote/local/pick', {})
if (data?.path) {
setRoots([data.path])
setShowExisting(false)
} else if (data?.cancelled) {
return
} else {
setLocalPath(roots[0] || '')
setLocalBrowseOpen(true)
}
} catch (err) {
setError(errorMessage(err))
} finally {
if (mounted.current) setBusy(false)
}
}
const openRemoteBrowser = async () => {
if (!host) return
setError('')
const recent = workspaces.find((row) => row.hostId === host.id)
const startPath = roots[0] || recent?.remotePath || host.defaultPath || '~'
if (hostStatus === 'online') {
setBrowsePath(startPath)
setDirReady(false)
setBrowseOpen(true)
return
}
setConnecting(true)
try {
await api('POST', '/ssh-remote/hosts/test', { host: { id: host.id } })
if (!mounted.current) return
setBrowsePath(startPath)
setDirReady(false)
setBrowseOpen(true)
void load()
} catch (err) {
if (mounted.current) setError(errorMessage(err))
} finally {
if (mounted.current) setConnecting(false)
}
}
const pickFolder = () => {
if (busy || connecting) return
if (isLocal) void pickLocal()
else void openRemoteBrowser()
}
const openWorkspace = async (workspace) => {
if (!workspace) return
setBusy(true); setError('')
try {
const data = await api('POST', '/ssh-remote/workspaces/open', { id: workspace.id })
const target = data.workspace || workspace
const opened = target.nativeWorkspaceId ? openNativeWorkspace?.(target.nativeWorkspaceId) : false
onCreated?.(target)
if (!opened) {
setError(t('z.openFailed'))
return
}
onClose?.()
} catch (err) {
setError(errorMessage(err))
} finally {
if (mounted.current) setBusy(false)
}
}
const create = () => {
if (roots.length !== 1 || busy || connecting || jobId) return
setTrustOpen(true)
}
const runCreate = async () => {
if (roots.length !== 1 || busy || connecting || jobId) return
if (isLocal) {
if (!onLocalCreate) {
setError(t('z.project.createFailed'))
return
}
onLocalCreate(roots[0])
return
}
const path = roots[0]
const duplicate = workspaces.find((row) => row.hostId === host.id && row.remotePath === path)
if (duplicate) {
void openWorkspace(duplicate)
return
}
setBusy(true); setError('')
try {
const data = await api('POST', '/ssh-remote/workspaces/create', {
hostId: host.id,
remotePath: path,
name: name.trim() || undefined,
syncCredentials: settings ? settings.syncCredentials !== false : true,
createIfMissing: settings ? settings.createIfMissing !== false : true
})
if (!mounted.current) return
setJobId(data.jobId)
} catch (err) {
setError(errorMessage(err))
} finally {
if (mounted.current) setBusy(false)
}
}
const folderMode = browseOpen || localBrowseOpen
const title = folderMode ? t('z.folder.title') : t('z.project.create')
const canCreate = roots.length === 1 && !busy && !connecting && !jobId
const headerRow = h('div', { className: 'rem-create-head' },
h('h2', { className: 'rem-create-title', id: 'rem-project-title' }, title),
h(IconBtn, {
name: 'x',
title: t('common.close'),
'aria-label': t('common.close'),
onClick: () => {
if (busy || connecting) return
onClose?.()
}
})
)
const deviceMenuItems = [
localAvailable ? h('button', {
key: 'local',
type: 'button',
role: 'option',
className: 'rem-select-item',
'data-selected': isLocal ? 'true' : 'false',
'aria-selected': isLocal ? 'true' : 'false',
onClick: () => chooseDevice('local')
},
isLocal ? h('span', { className: 'rem-select-check' }, h(Icon, { name: 'check', size: 14 })) : null,
h(DeviceLabel, { label: t('z.project.thisComputer'), local: true })
) : null,
...hosts.map((row) => h('button', {
key: row.id,
type: 'button',
role: 'option',
className: 'rem-select-item',
'data-device-id': row.id,
'data-selected': deviceId === row.id ? 'true' : 'false',
'aria-selected': deviceId === row.id ? 'true' : 'false',
onClick: () => chooseDevice(row.id)
},
deviceId === row.id ? h('span', { className: 'rem-select-check' }, h(Icon, { name: 'check', size: 14 })) : null,
h(DeviceLabel, { label: row.name, status: statusOf(row) })
)),
hosts.length > 0 ? h('div', { key: 'sep', className: 'rem-select-sep', role: 'presentation' }) : null,
h('button', {
key: 'add',
type: 'button',
className: 'rem-select-item rem-select-add',
onClick: () => { setMenuOpen(false); setAddOpen(true) }
}, h(Icon, { name: 'plus', size: 16 }), t('z.project.addRemoteDevice'))
].filter(Boolean)
const existingBlock = !isLocal && host
? showExisting
? h('div', { className: 'rem-folder-list' },
existing.length > 0
? existing.map((row) => h('button', {
key: row.id,
type: 'button',
className: 'rem-folder-add',
onClick: () => void openWorkspace(row)
},
h(Icon, { name: 'folder', size: 16 }),
h('span', { className: 'rem-folder-name', title: row.remotePath }, row.name || projectBaseName(row.remotePath)),
h('span', { className: 'rem-folder-empty-hint', style: { marginLeft: 'auto' } }, row.remotePath)
))
: h('p', { className: 'rem-existing-hint', style: { padding: '12px' } }, t('z.project.noExisting')),
h('button', {
type: 'button',
className: 'rem-folder-add',
onClick: () => setShowExisting(false)
}, h(Icon, { name: 'chevronLeft', size: 16 }), t('common.back'))
)
: h('p', { className: 'rem-existing-hint' },
t('z.project.existingHint'),
h('button', {
type: 'button',
className: 'rem-link',
'data-testid': 'virtual-project-existing',
onClick: () => setShowExisting(true)
}, t('z.project.existingAction'), h(Icon, { name: 'chevronRight', size: 14 }))
)
: null
const browseButtonLabel = busy
? t('common.loading')
: connecting
? t('z.connecting')
: isLocal
? t('z.folder.select')
: hostStatus === 'online' ? t('z.folder.select') : t('z.project.connectAndBrowse')
const browseHint = isLocal
? t('z.project.browseHint')
: hostStatus === 'online'
? t('z.project.browseHint')
: t('z.project.connectAndBrowseHint', { status: t(`z.project.deviceStatus.${hostStatus}`) })
const createBody = h('div', { className: 'rem-create-body' },
h('div', { className: 'rem-create-field' },
h('label', { className: 'sshR-fieldLabel', htmlFor: 'rem-project-name' }, t('z.project.name')),
h('input', {
id: 'rem-project-name',
className: 'rem-input rem-create-input',
'data-testid': 'virtual-project-name',
autoFocus: true,
value: name,
placeholder: t('z.project.new'),
disabled: busy || Boolean(jobId),
onChange: (event) => setName(event.target.value)
})
),
h('div', { className: 'rem-create-field' },
h('span', { className: 'sshR-fieldLabel', id: 'rem-project-device-label' }, t('z.project.device')),
h('div', { className: 'rem-select-wrap', ref: menuRef },
h('button', {
type: 'button',
id: 'rem-project-device',
ref: deviceButtonRef,
className: 'rem-select-trigger',
'data-testid': 'virtual-project-device',
'aria-expanded': menuOpen ? 'true' : 'false',
'aria-haspopup': 'listbox',
'aria-controls': 'rem-project-device-menu',
'aria-labelledby': 'rem-project-device-label',
disabled: busy || Boolean(jobId),
onClick: () => setMenuOpen((old) => !old)
},
h(DeviceLabel, {
label: isLocal ? t('z.project.thisComputer') : (host?.name || deviceId),
status: isLocal ? null : hostStatus,
local: isLocal
}),
h(Icon, { name: 'chevronDown', size: 14 })
)
)
),
existingBlock,
h('div', {
className: 'rem-folders',
role: 'group',
'aria-labelledby': 'rem-project-folders-label'
},
h('span', { className: 'sshR-fieldLabel', id: 'rem-project-folders-label' }, t('z.project.folders')),
roots.length > 0
? h('div', { className: 'rem-folder-list', 'data-testid': 'virtual-project-roots' },
roots.map((path) => h('div', { key: path, className: 'rem-folder-row', 'data-testid': 'virtual-project-root-row' },
h(Icon, { name: 'folder', size: 16 }),
h('span', {
className: `rem-folder-name${isLocal ? ' break' : ''}`,
title: path,
'data-testid': 'virtual-project-root-name'
}, isLocal ? path : projectBaseName(path)),
h('span', { className: 'rem-primary-badge', 'data-testid': 'virtual-project-primary' }, t('z.project.primary')),
h(IconBtn, {
name: 'x',
className: 'rem-folder-remove',
title: t('z.project.removeFolder'),
'aria-label': t('z.project.removeFolder'),
'data-testid': 'virtual-project-remove-folder',
disabled: busy,
onClick: () => setRoots([])
})
)),
h('button', {
type: 'button',
className: 'rem-folder-add',
'data-testid': 'virtual-project-browse',
disabled: busy || connecting,
onClick: pickFolder
}, h(Icon, { name: 'folderPlus', size: 16 }),
!isLocal && hostStatus !== 'online' ? t('z.project.connectAndBrowse') : t('z.project.addSourceFolder'))
)
: h('button', {
type: 'button',
className: 'rem-folder-empty',
'data-testid': 'virtual-project-browse',
disabled: busy || connecting || (isLocal && !localAvailable),
onClick: pickFolder
},
h('span', { className: 'rem-folder-empty-icon' }, h(Icon, { name: 'folderPlus', size: 16 })),
h('span', { className: 'rem-folder-empty-title' }, browseButtonLabel),
h('span', { className: 'rem-folder-empty-hint' }, browseHint)
)
),
error ? h('p', { className: 'rem-create-error', role: 'alert' }, error) : null
)
const createFooter = h('div', { className: 'rem-create-foot' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost',
onClick: onClose,
disabled: busy
}, t('z.project.cancel')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default',
'data-testid': 'virtual-project-save',
disabled: !canCreate,
onClick: () => void create()
}, busy ? h(Spinner, { className: 'rem-spin' }) : null, t('z.project.create'))
)
const browseBody = host
? h('div', { className: 'rem-folder-modal', 'data-testid': 'virtual-project-directory-browser' },
h(RemoteBrowser, {
hostId: host.id,
value: browsePath,
onChange: setBrowsePath,
allowMissing: true,
onNavState: setDirReady
}),
h('div', { className: 'rem-folder-foot' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary',
onClick: () => setBrowseOpen(false)
}, t('common.cancel')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default',
'data-testid': 'directory-browser-confirm',
disabled: !browsePath.trim() || !dirReady,
onClick: () => {
setRoots([browsePath])
setBrowseOpen(false)
}
}, t('z.folder.select'))
)
)
: null
const localBrowseBody = h('div', { className: 'rem-folder-modal', 'data-testid': 'virtual-project-directory-browser' },
h(LocalBrowser, {
value: localPath,
onChange: setLocalPath
}),
h('div', { className: 'rem-folder-foot' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary',
onClick: () => setLocalBrowseOpen(false)
}, t('common.cancel')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default',
'data-testid': 'directory-browser-confirm',
disabled: !localPath.trim(),
onClick: () => {
setRoots([localPath])
setLocalBrowseOpen(false)
}
}, t('z.folder.select'))
)
)
return h('div', {
className: 'rem-ui rem-overlay',
onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onClose?.() }
},
h('div', { className: 'rem-create-center' },
h('div', {
ref: dialogRef,
className: 'rem-dialog rem-create',
role: 'dialog',
'aria-modal': 'true',
'aria-labelledby': 'rem-project-title',
tabIndex: -1
},
headerRow,
folderMode ? (browseOpen ? browseBody : localBrowseBody) : createBody,
folderMode ? null : createFooter
)
),
switchConfirm ? h(Modal, {
title: t('z.project.switchDevice'),
footer: [
h('button', {
key: 'cancel',
type: 'button',
className: 'rem-btn rem-btn-secondary',
autoFocus: true,
onClick: () => setSwitchConfirm(null)
}, t('common.cancel')),
h('button', {
key: 'switch',
type: 'button',
className: 'rem-btn rem-btn-default',
onClick: () => {
const nextId = switchConfirm
setSwitchConfirm(null)
applyDevice(nextId)
}
}, t('common.ok'))
]
},
h('p', { className: 'rem-desc', style: { margin: 0 } }, t('z.project.switchDeviceDescription'))
) : null,
trustOpen ? h(FolderTrustDialog, {
deviceLabel: isLocal ? t('z.project.thisComputer') : (host?.name || deviceId),
roots,
onCancel: () => setTrustOpen(false),
onConfirm: () => {
setTrustOpen(false)
void runCreate()
}
}) : null,
h(AnchoredMenu, {
open: menuOpen,
anchorRef: deviceButtonRef,
className: 'rem-select-menu',
role: 'listbox',
menuId: 'rem-project-device-menu',
ariaLabelledby: 'rem-project-device-label',
onClose: () => setMenuOpen(false),
children: deviceMenuItems
}),
jobId ? h(JobModal, {
jobId,
title: t('z.project.create'),
onClose: () => setJobId(''),
onDone: (job) => {
if (job.state === 'succeeded') {
setJobId('')
void openWorkspace(job.result)
}
}
}) : null,
addOpen ? h(RemoteDialog, {
mode: 'device-management',
onClose: () => setAddOpen(false),
onManaged: (createdHost) => {
setAddOpen(false)
void load(createdHost?.id)
}
}) : null
)
}
function FolderTrustDialog({ deviceLabel, roots, onCancel, onConfirm }) {
const cardRef = useSshModalA11y(true)
const titleIdRef = useRef('')
const descIdRef = useRef('')
if (!titleIdRef.current) titleIdRef.current = sshA11yId('sshR-trust-title')
if (!descIdRef.current) descIdRef.current = sshA11yId('sshR-trust-desc')
const titleId = titleIdRef.current
const descId = descIdRef.current
useEffect(() => {
const onKey = (event) => {
if (event.key === 'Escape' && sshDialogStack.length === 0) onCancel()
}
window.addEventListener('keydown', onKey)
return () => window.removeEventListener('keydown', onKey)
}, [onCancel])
return h('div', {
className: 'rem-ui rem-overlay',
onMouseDown: (event) => { if (event.target === event.currentTarget) onCancel() }
},
h('div', { className: 'rem-create-center' },
h('div', {
ref: cardRef,
className: 'rem-dialog rem-trust',
role: 'dialog',
'aria-modal': 'true',
'aria-labelledby': titleId,
'aria-describedby': descId,
tabIndex: -1,
'data-testid': 'project-folder-trust-dialog'
},
h('h2', { className: 'rem-trust-title', id: titleId }, t('z.project.trustFolderTitle')),
h('div', { className: 'rem-trust-meta' },
h('p', { className: 'rem-trust-device' }, deviceLabel),
h('ul', { className: 'rem-trust-list' },
(roots || []).map((path) => h('li', {
key: path,
className: 'rem-trust-path',
'data-testid': 'project-folder-trust-path'
}, path))
)
),
h('p', { className: 'rem-trust-desc', id: descId }, t('z.project.trustFolderDescription')),
h('div', { className: 'rem-trust-foot' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary',
'data-autofocus': 'true',
'data-testid': 'project-folder-trust-cancel',
onClick: onCancel
}, t('z.project.cancel')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default',
'data-testid': 'project-folder-trust-confirm',
onClick: onConfirm
}, t('z.project.trustFolderConfirm'))
)
)
)
)
}
Object.assign(DICT.zh, {
'forwards.title': '端口转发',
'forwards.count': '{count} 条规则',
'forwards.add': '添加规则',
'forwards.refresh': '刷新',
'forwards.loadFailed': '规则加载失败',
'forwards.empty': '还没有端口转发规则。添加后可以在这里访问远端服务。',
'forwards.emptyAction': '添加第一条规则',
'forwards.dirLocal': '本机 → 远端 (-L)',
'forwards.dirRemote': '远端 → 本机 (-R)',
'forwards.direction': '方向',
'forwards.stateRunning': '运行中',
'forwards.stateStopped': '已停止',
'forwards.stateStarting': '启动中',
'forwards.stateStopping': '停止中',
'forwards.stateError': '异常：{message}',
'forwards.start': '开始',
'forwards.stop': '停止',
'forwards.edit': '编辑',
'forwards.more': '更多',
'forwards.copyAddress': '复制地址',
'forwards.open': '打开',
'forwards.delete': '删除',
'forwards.deleteTitle': '删除这条规则？',
'forwards.deleteBody': '删除后这条规则会从设备上移除；正在运行的隧道会先停止。',
'forwards.copyUnavailable': '这条规则还没有可用地址，先启动规则再复制。',
'forwards.autoStart': '设备连接时自动启动',
'forwards.auto': '自动',
'forwards.autoPort': '自动端口',
'forwards.autoHint': '自动从 39400–39800 选择空闲端口',
'forwards.localSide': '本机 {port}',
'forwards.portShift': '端口已被占用，已改用 {port}',
'forwards.copied': '地址已复制',
'forwards.copyFailed': '复制失败',
'forwards.dialogAdd': '添加端口转发',
'forwards.dialogEdit': '编辑端口转发',
'forwards.localPort': '本机端口',
'forwards.localOnly': '仅本机可访问，不会暴露到局域网。',
'forwards.remoteHost': '远端地址',
'forwards.remotePort': '远端端口',
'forwards.remoteListenPort': '远端监听端口',
'forwards.pickPort': '从远端监听端口选择',
'forwards.pickTitle': '远端正在监听的端口',
'forwards.pickEmpty': '没有可选的监听端口',
'forwards.picking': '正在扫描远端端口…',
'forwards.pickScanFailed': '端口扫描失败：{message}',
'forwards.label': '标签',
'forwards.labelPlaceholder': '可选，例如「数据库」',
'forwards.invalidLocalPort': '本机端口需为 1–65535 的整数',
'forwards.invalidRemotePort': '远端端口需为 1–65535 的整数',
'forwards.invalidRemoteHost': '远端地址不能为空，且不能包含空格',
'forwards.invalidLabel': '标签最多 64 个字符',
'forwards.removeFailed': '删除失败',
'forwards.retry': '重试',
'forwards.hintBindFailed': '本机端口被占用；可改用「自动」端口，或换一个 39400–39800 之外的端口。',
'forwards.hintRemoteDenied': '远端拒绝监听该端口：换一个远端端口，或确认远端 sshd 允许端口转发。',
'forwards.hintOffline': '设备连接已断开；重新连接后再试。',
'forwards.offline': '设备未在线，暂时无法启动转发'
})
Object.assign(DICT.en, {
'forwards.title': 'Port forwards',
'forwards.count': '{count} rules',
'forwards.add': 'Add rule',
'forwards.refresh': 'Refresh',
'forwards.loadFailed': 'Could not load forwarding rules',
'forwards.empty': 'No port forwarding rules yet. Add one to reach remote services here.',
'forwards.emptyAction': 'Add the first rule',
'forwards.dirLocal': 'Local → remote (-L)',
'forwards.dirRemote': 'Remote → local (-R)',
'forwards.direction': 'Direction',
'forwards.stateRunning': 'Running',
'forwards.stateStopped': 'Stopped',
'forwards.stateStarting': 'Starting',
'forwards.stateStopping': 'Stopping',
'forwards.stateError': 'Error: {message}',
'forwards.start': 'Start',
'forwards.stop': 'Stop',
'forwards.edit': 'Edit',
'forwards.more': 'More',
'forwards.copyAddress': 'Copy address',
'forwards.open': 'Open',
'forwards.delete': 'Delete',
'forwards.deleteTitle': 'Delete this rule?',
'forwards.deleteBody': 'The rule is removed from this device; a running tunnel is stopped first.',
'forwards.copyUnavailable': 'This rule has no usable address yet; start it before copying.',
'forwards.autoStart': 'Start when the device connects',
'forwards.auto': 'Auto',
'forwards.autoPort': 'auto port',
'forwards.autoHint': 'Picks a free port from 39400–39800',
'forwards.localSide': 'local {port}',
'forwards.portShift': 'Port was in use, switched to {port}',
'forwards.copied': 'Address copied',
'forwards.copyFailed': 'Could not copy',
'forwards.dialogAdd': 'Add port forward',
'forwards.dialogEdit': 'Edit port forward',
'forwards.localPort': 'Local port',
'forwards.localOnly': 'Only reachable from this device; nothing is exposed to the LAN.',
'forwards.remoteHost': 'Remote host',
'forwards.remotePort': 'Remote port',
'forwards.remoteListenPort': 'Remote listen port',
'forwards.pickPort': 'Pick a remote listening port',
'forwards.pickTitle': 'Ports listening on the remote host',
'forwards.pickEmpty': 'No listening ports to pick',
'forwards.picking': 'Scanning remote ports…',
'forwards.pickScanFailed': 'Port scan failed: {message}',
'forwards.label': 'Label',
'forwards.labelPlaceholder': 'Optional, e.g. database',
'forwards.invalidLocalPort': 'Local port must be an integer from 1 to 65535',
'forwards.invalidRemotePort': 'Remote port must be an integer from 1 to 65535',
'forwards.invalidRemoteHost': 'Remote host cannot be empty or contain spaces',
'forwards.invalidLabel': 'Label is limited to 64 characters',
'forwards.removeFailed': 'Could not delete',
'forwards.retry': 'Retry',
'forwards.hintBindFailed': 'That local port is in use; use an auto port or pick one outside 39400-39800.',
'forwards.hintRemoteDenied': 'The remote side refused to listen there; pick another remote port or allow forwarding in sshd.',
'forwards.hintOffline': 'The device connection dropped; reconnect and try again.',
'forwards.offline': 'The device is offline, so forwards cannot start yet'
})
const FORWARDS_POLL_MS = 5000
const FORWARDS_TOAST_MS = 4000
function forwardsAutostartStore() {
if (!forwardsAutostartStore.marks) forwardsAutostartStore.marks = new Set()
return forwardsAutostartStore.marks
}
function forwardsIsOnline(host) {
if (!host) return false
if (typeof panelPresence === 'function') {
try {
const presence = panelPresence(host, [])
if (presence && typeof presence.online === 'boolean') return presence.online
} catch (error) {
}
}
return host.connState === 'connected'
}
function requestForwardsAutostart(hostId, after) {
const id = String(hostId || '')
if (!id) return false
const marks = forwardsAutostartStore()
marks.add(id)
void api('POST', '/ssh-remote/forwards/action', { op: 'autostart', hostId: id })
.then((data) => { if (typeof after === 'function') after(data) })
.catch(() => { marks.delete(id) })
return true
}
function syncForwardsAutostart(host) {
const id = String(host?.id || '')
if (!id) return false
const marks = forwardsAutostartStore()
if (!forwardsIsOnline(host)) {
marks.delete(id)
return false
}
if (marks.has(id)) return false
return requestForwardsAutostart(id)
}
function forwardApiPath(suffix) {
return `/ssh-remote/forwards${suffix || ''}`
}
function forwardBoundPort(row) {
const port = Number(row?.boundPort)
return Number.isFinite(port) && port > 0 ? port : 0
}
function forwardAccessAddress(row) {
if (!row) return ''
if (row.direction === 'remote') {
const port = forwardBoundPort(row) || Number(row.remotePort) || 0
return port > 0 ? `127.0.0.1:${port}` : ''
}
const port = forwardBoundPort(row) || Number(row.localPort) || 0
return port > 0 ? `127.0.0.1:${port}` : ''
}
function forwardDescription(row) {
if (!row) return ''
const remoteHost = String(row.remoteHost || '127.0.0.1')
const remotePort = Number(row.remotePort) || 0
if (row.direction === 'remote') {
const listenPort = forwardBoundPort(row) || remotePort
const left = listenPort > 0 ? `127.0.0.1:${listenPort}` : `127.0.0.1:${t('forwards.autoPort')}`
const right = t('forwards.localSide', { port: Number(row.localPort) || '?' })
return `${left} → ${right}`
}
const port = forwardBoundPort(row) || Number(row.localPort) || 0
const left = port > 0 ? `127.0.0.1:${port}` : `127.0.0.1:${t('forwards.autoPort')}`
return `${left} → ${remoteHost}:${remotePort > 0 ? remotePort : '?'}`
}
function forwardStateSpec(row, busyOp) {
const state = String(row?.state || 'stopped')
const op = String(busyOp || '')
if (state === 'listening') {
if (op === 'stop') return { tone: 'warn', dot: 'warn', text: t('forwards.stateStopping') }
return { tone: 'success', dot: 'success', text: t('forwards.stateRunning') }
}
if (state === 'starting') return { tone: 'progress', dot: 'progress', text: t('forwards.stateStarting') }
if (state === 'stopping') return { tone: 'warn', dot: 'warn', text: t('forwards.stateStopping') }
if (state === 'error') {
const message = String(row?.error || t('common.unknownError'))
return { tone: 'error', dot: 'error', text: t('forwards.stateError', { message }) }
}
if (op === 'start') return { tone: 'progress', dot: 'progress', text: t('forwards.stateStarting') }
return { tone: 'neutral', dot: 'idle', text: t('forwards.stateStopped') }
}
function forwardErrorHint(code) {
const key = String(code || '')
if (key === 'forward-bind-failed' || key === 'runtime-port-in-use') return t('forwards.hintBindFailed')
if (key === 'forward-remote-denied') return t('forwards.hintRemoteDenied')
if (key === 'terminal-offline' || key === 'route-none' || key === 'route-all-failed') return t('forwards.hintOffline')
return ''
}
function forwardDraftOf(rule) {
const direction = rule?.direction === 'remote' ? 'remote' : 'local'
const localPort = Number(rule?.localPort) || 0
const remotePort = Number(rule?.remotePort) || 0
return {
direction,
auto: direction === 'local' && localPort === 0,
localPort: localPort > 0 ? String(localPort) : '',
remoteHost: String(rule?.remoteHost || '127.0.0.1'),
remotePort: remotePort > 0 ? String(remotePort) : '',
label: String(rule?.label || ''),
autoStart: rule ? rule.autoStart === true : true
}
}
function forwardPatchOf(draft) {
const direction = draft.direction === 'remote' ? 'remote' : 'local'
const auto = direction === 'local' && draft.auto === true
return {
direction,
localPort: auto ? 0 : Number(String(draft.localPort ?? '').trim()),
remoteHost: direction === 'local' ? String(draft.remoteHost ?? '').trim() : '127.0.0.1',
remotePort: Number(String(draft.remotePort ?? '').trim()),
autoStart: draft.autoStart === true,
label: String(draft.label ?? '').trim()
}
}
function forwardDraftError(draft) {
const direction = draft.direction === 'remote' ? 'remote' : 'local'
const auto = direction === 'local' && draft.auto === true
if (!auto) {
const localPort = Number(String(draft.localPort ?? '').trim())
if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) return t('forwards.invalidLocalPort')
}
const remotePort = Number(String(draft.remotePort ?? '').trim())
if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535) return t('forwards.invalidRemotePort')
if (direction === 'local') {
const remoteHost = String(draft.remoteHost ?? '').trim()
if (!remoteHost || remoteHost.length > 255 || /\s/u.test(remoteHost)) return t('forwards.invalidRemoteHost')
}
if ([...String(draft.label ?? '').trim()].length > 64) return t('forwards.invalidLabel')
return ''
}
function forwardRuntimeChanged(rule, patch) {
if (!rule || !patch) return false
const direction = rule.direction === 'remote' ? 'remote' : 'local'
if (direction !== patch.direction) return true
if ((Number(rule.localPort) || 0) !== (Number(patch.localPort) || 0)) return true
if ((Number(rule.remotePort) || 0) !== (Number(patch.remotePort) || 0)) return true
if (direction !== 'local') return false
return String(rule.remoteHost || '127.0.0.1') !== String(patch.remoteHost || '127.0.0.1')
}
function ForwardRule(props) {
const row = props.row || {}
const [menuOpen, setMenuOpen] = useState(false)
const wrapRef = useRef(null)
useEffect(() => {
if (!menuOpen) return undefined
const onDown = (event) => {
if (wrapRef.current && !wrapRef.current.contains(event.target)) setMenuOpen(false)
}
const onKey = (event) => {
if (event.key === 'Escape') setMenuOpen(false)
}
document.addEventListener('mousedown', onDown)
document.addEventListener('keydown', onKey)
return () => {
document.removeEventListener('mousedown', onDown)
document.removeEventListener('keydown', onKey)
}
}, [menuOpen])
const direction = row.direction === 'remote' ? 'remote' : 'local'
const state = String(row.state || 'stopped')
const stateSpec = forwardStateSpec(row, props.busyOp)
const running = state === 'listening' || state === 'starting'
const busy = Boolean(props.busy)
const address = forwardAccessAddress(row)
const canOpen = direction === 'local' && state === 'listening' && forwardBoundPort(row) > 0
const rowError = String(props.error || '')
const errorCode = String(row.errorCode || '')
const failed = state === 'error' || Boolean(rowError)
const errorMessage = rowError || String(row.error || t('common.unknownError'))
const errorHint = forwardErrorHint(errorCode)
const retry = state === 'error' && props.onRetry ? () => props.onRetry(row) : undefined
const actions = h('div', { className: 'sshR-ports-actions' },
h(Btn, {
kind: 'outline',
size: 'sm',
disabled: busy || state === 'stopping',
loading: busy && props.busyOp === (running ? 'stop' : 'start'),
onClick: () => (props.onToggle ? props.onToggle(row) : undefined)
}, running ? t('forwards.stop') : t('forwards.start')),
h(Btn, {
kind: 'ghost',
size: 'icon',
title: t('forwards.edit'),
'aria-label': t('forwards.edit'),
disabled: busy,
icon: h(Icon, { name: 'edit', size: 14 }),
onClick: () => (props.onEdit ? props.onEdit(row) : undefined)
}),
h('div', { className: 'sshR-ports-morewrap', ref: wrapRef },
h(Btn, {
kind: 'ghost',
size: 'icon',
title: t('forwards.more'),
'aria-label': t('forwards.more'),
'aria-haspopup': 'menu',
'aria-expanded': menuOpen ? 'true' : 'false',
icon: h(Icon, { name: 'more', size: 14 }),
onClick: () => setMenuOpen((open) => !open)
}),
menuOpen ? h('div', { className: 'sshR-menu', role: 'menu', 'aria-label': t('forwards.more') },
h('button', {
type: 'button',
role: 'menuitem',
className: 'sshR-menu-item',
'aria-disabled': address ? undefined : 'true',
onClick: () => {
setMenuOpen(false)
if (!address) {
if (props.onCopyUnavailable) props.onCopyUnavailable(row)
return
}
if (props.onCopy) props.onCopy(row)
}
}, h(Icon, { name: 'copy', size: 14 }), h('span', { className: 'sshR-truncate' }, t('forwards.copyAddress'))),
canOpen ? h('button', {
type: 'button',
role: 'menuitem',
className: 'sshR-menu-item',
onClick: () => { setMenuOpen(false); if (props.onOpen) props.onOpen(row) }
}, h(Icon, { name: 'box', size: 14 }), h('span', { className: 'sshR-truncate' }, t('forwards.open'))) : null,
h('div', { className: 'sshR-menu-sep', role: 'separator' }),
h('button', {
type: 'button',
role: 'menuitem',
className: 'sshR-menu-item',
'data-danger': 'true',
disabled: busy,
onClick: () => { setMenuOpen(false); if (props.onRemove) props.onRemove(row) }
}, h(Icon, { name: 'trash', size: 14 }), h('span', { className: 'sshR-truncate' }, t('forwards.delete')))
) : null
)
)
return h('div', {
className: 'sshR-ports-rule',
'data-state': state
},
h('div', { className: 'sshR-ports-main' },
h('div', { className: 'sshR-ports-head' },
h(Tag, { tone: direction === 'local' ? 'brand' : 'neutral' }, direction === 'local' ? '-L' : '-R'),
h('span', { className: 'sshR-ports-desc sshR-truncate', title: forwardDescription(row) }, forwardDescription(row)),
row.label ? h('span', { className: 'sshR-caption sshR-truncate' }, String(row.label)) : null
),
h('div', { className: 'sshR-ports-meta' },
h('span', {
className: 'sshR-ports-state',
'data-tone': stateSpec.tone,
'aria-live': 'polite'
},
h(StateDot, { tone: stateSpec.dot, size: 8 }),
h('span', { className: 'sshR-ports-state-text', title: stateSpec.text }, stateSpec.text)
),
h(Check, {
checked: row.autoStart === true,
disabled: busy,
label: t('forwards.autoStart'),
onChange: (next) => { if (props.onAutoStart) props.onAutoStart(row, next) }
})
)
),
actions,
failed ? h(ErrorRow, {
message: errorMessage,
detail: errorHint,
code: errorCode,
className: 'sshR-ports-rule-error',
retryLabel: t('forwards.retry'),
onRetry: retry,
onDismiss: props.onDismissError
}) : null
)
}
function ForwardEditor(props) {
const rule = props.rule || null
const editing = Boolean(rule?.id)
const [draft, setDraft] = useState(() => forwardDraftOf(rule))
const [saving, setSaving] = useState(false)
const [error, setError] = useState('')
const [picker, setPicker] = useState(null)
const aliveRef = useRef(true)
useEffect(() => () => { aliveRef.current = false }, [])
const direction = draft.direction === 'remote' ? 'remote' : 'local'
const auto = direction === 'local' && draft.auto === true
const setField = (name, value) => setDraft((current) => ({ ...current, [name]: value }))
const setDirection = (next) => setDraft((current) => ({
...current,
direction: next === 'remote' ? 'remote' : 'local',
auto: next === 'remote' ? false : current.auto
}))
const pickPorts = async () => {
if (picker && picker.loading) return
setPicker({ loading: true, rows: [], error: '', open: true })
try {
const query = `?hostId=${encodeURIComponent(props.hostId)}&direction=remote`
const data = await api('GET', forwardApiPath(`/ports${query}`))
if (!aliveRef.current) return
const rows = Array.isArray(data?.remote) ? data.remote : []
setPicker({ loading: false, rows, error: data?.error ? String(data.error) : '', open: true })
} catch (failure) {
if (!aliveRef.current) return
setPicker({ loading: false, rows: [], error: errorMessage(failure), open: true })
}
}
const submit = async () => {
if (saving) return
const message = forwardDraftError(draft)
if (message) {
setError(message)
return
}
setSaving(true)
setError('')
try {
const result = await props.onSave(rule, draft)
if (result && result.closed === true) return
if (props.onClose) props.onClose()
} catch (failure) {
setError(errorMessage(failure))
setSaving(false)
}
}
const idPrefix = editing ? 'sshR-forward-edit-' : 'sshR-forward-add-'
const portPicker = picker && picker.open ? h('div', { className: 'sshR-ports-portpick' },
h('div', { className: 'sshR-ports-picktitle' },
h('span', null, t('forwards.pickTitle')),
h(Btn, {
kind: 'ghost',
size: 'sm',
title: t('common.close'),
'aria-label': t('common.close'),
icon: h(Icon, { name: 'x', size: 12 }),
onClick: () => setPicker(null)
})
),
picker.loading ? h('div', { className: 'sshR-ports-loading' }, h(Spinner, { size: 14 }), h('span', { className: 'sshR-caption' }, t('forwards.picking'))) : null,
picker.error ? h(ErrorRow, { message: t('forwards.pickScanFailed', { message: picker.error }) }) : null,
!picker.loading && !picker.error && picker.rows.length === 0
? h('div', { className: 'sshR-caption' }, t('forwards.pickEmpty'))
: null,
picker.rows.length > 0 ? h(ScrollArea, { className: 'sshR-ports-portlist' },
picker.rows.map((entry) => h('button', {
key: `${entry.address || ''}:${entry.port}`,
type: 'button',
className: 'sshR-ports-portrow',
onClick: () => {
setField('remotePort', String(entry.port))
setPicker(null)
}
},
h('span', { className: 'sshR-ports-portnum' }, String(entry.port)),
entry.process ? h('span', { className: 'sshR-ports-portproc' }, String(entry.process)) : h('span', { className: 'sshR-ports-portproc' }),
entry.address ? h('span', { className: 'sshR-ports-portaddr' }, String(entry.address)) : null
))
) : null
) : null
return h(Modal, {
open: true,
title: editing ? t('forwards.dialogEdit') : t('forwards.dialogAdd'),
width: 480,
className: 'sshR-ports-dialog',
onClose: props.onClose,
footer: h('div', { className: 'sshR-row' },
h(Btn, { kind: 'outline', disabled: saving, onClick: props.onClose }, t('common.cancel')),
h(Btn, { kind: 'primary', loading: saving, onClick: () => void submit() }, t('common.save'))
)
},
h('div', { className: 'sshR-ports-form' },
h(Field, { label: t('forwards.direction') },
h(SegmentedTabs, {
className: 'sshR-ports-tabs',
label: t('forwards.direction'),
value: direction,
items: [
{ value: 'local', label: t('forwards.dirLocal') },
{ value: 'remote', label: t('forwards.dirRemote') }
],
onChange: setDirection
})
),
h('div', { className: 'sshR-ports-grid' },
h(Field, {
label: t('forwards.localPort'),
hint: auto ? t('forwards.autoHint') : ''
},
h(Input, {
id: `${idPrefix}local`,
value: auto ? '' : draft.localPort,
placeholder: auto ? t('forwards.autoPort') : '39400',
disabled: auto || saving,
inputMode: 'numeric',
onChange: (next) => setField('localPort', next)
}),
direction === 'local'
? h(Check, {
checked: Boolean(draft.auto),
disabled: saving,
label: t('forwards.auto'),
onChange: (next) => setDraft((current) => ({ ...current, auto: Boolean(next) }))
})
: null
),
h(Field, { label: direction === 'local' ? t('forwards.remotePort') : t('forwards.remoteListenPort') },
h(Input, {
id: `${idPrefix}remote-port`,
value: draft.remotePort,
placeholder: '5432',
disabled: saving,
inputMode: 'numeric',
onChange: (next) => setField('remotePort', next)
}),
h('div', { className: 'sshR-ports-pickrow' },
h(Btn, {
kind: 'ghost',
size: 'sm',
disabled: saving,
icon: h(Icon, { name: 'search', size: 14 }),
onClick: () => void pickPorts()
}, t('forwards.pickPort'))
)
)
),
direction === 'local'
? h(Field, { label: t('forwards.remoteHost') },
h(Input, {
id: `${idPrefix}remote-host`,
value: draft.remoteHost,
placeholder: '127.0.0.1',
disabled: saving,
onChange: (next) => setField('remoteHost', next)
})
)
: null,
portPicker,
h(Field, { label: t('forwards.label') },
h(Input, {
id: `${idPrefix}label`,
value: draft.label,
placeholder: t('forwards.labelPlaceholder'),
disabled: saving,
maxLength: 64,
onChange: (next) => setField('label', next)
})
),
h(Check, {
checked: Boolean(draft.autoStart),
disabled: saving,
label: t('forwards.autoStart'),
onChange: (next) => setDraft((current) => ({ ...current, autoStart: Boolean(next) }))
}),
error ? h(ErrorRow, { message: error }) : null
)
)
}
function ForwardsSection(props) {
const host = props.host || null
const hostId = String(host?.id || '')
const online = forwardsIsOnline(host)
const visible = useVisibility()
const [rows, setRows] = useState([])
const [loading, setLoading] = useState(Boolean(hostId))
const [loadError, setLoadError] = useState('')
const [rowErrors, setRowErrors] = useState({})
const [busy, setBusy] = useState(null)
const [editor, setEditor] = useState(null)
const [toast, setToast] = useState(null)
const seqRef = useRef(0)
const mountedRef = useRef(true)
const toastTimerRef = useRef(null)
useEffect(() => {
mountedRef.current = true
return () => {
mountedRef.current = false
if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
}
}, [])
const showToast = useCallback((text, tone) => {
if (!text) return
setToast({ text, tone: tone || 'info' })
if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
toastTimerRef.current = setTimeout(() => {
toastTimerRef.current = null
if (mountedRef.current) setToast(null)
}, FORWARDS_TOAST_MS)
}, [])
const notifyPortShift = useCallback((rule) => {
if (!rule) return
const requested = rule.direction === 'remote' ? Number(rule.remotePort) : Number(rule.localPort)
const bound = forwardBoundPort(rule)
if (Number(requested) > 0 && bound > 0 && bound !== Number(requested)) {
showToast(t('forwards.portShift', { port: bound }), 'warn')
}
}, [showToast])
const applyRows = useCallback((data) => {
if (!data || !Array.isArray(data.forwards)) return false
setRows(data.forwards)
return true
}, [])
const refresh = useCallback(async (options) => {
const silent = options && options.silent === true
if (!hostId) return
const seq = seqRef.current + 1
seqRef.current = seq
if (!silent) setLoading(true)
try {
const data = await api('GET', forwardApiPath(`?hostId=${encodeURIComponent(hostId)}`))
if (!mountedRef.current || seq !== seqRef.current) return
applyRows(data)
setLoadError('')
} catch (failure) {
if (!mountedRef.current || seq !== seqRef.current) return
if (!silent) setLoadError(errorMessage(failure))
} finally {
if (mountedRef.current && seq === seqRef.current && !silent) setLoading(false)
}
}, [hostId, applyRows])
useEffect(() => {
setRows([])
setRowErrors({})
setEditor(null)
setLoadError('')
if (!hostId) {
setLoading(false)
return
}
void refresh()
}, [hostId, refresh])
useEffect(() => {
if (!hostId) return undefined
const fired = syncForwardsAutostart(host)
if (!fired) return undefined
const timer = setTimeout(() => { void refresh({ silent: true }) }, 1200)
return () => clearTimeout(timer)
}, [hostId, online, refresh])
const hasActive = rows.some((row) => {
const state = String(row?.state || '')
return state === 'starting' || state === 'listening'
})
useEffect(() => {
if (!hostId || !hasActive || !visible) return undefined
const timer = setInterval(() => {
void refresh({ silent: true }).catch((error) => pollFailure(error, 'forwards'))
}, FORWARDS_POLL_MS)
return () => clearInterval(timer)
}, [hostId, hasActive, visible, refresh])
const setRowError = useCallback((id, message) => {
setRowErrors((current) => {
const next = { ...current }
if (message) next[id] = message
else delete next[id]
return next
})
}, [])
const runAction = useCallback(async (op, rule, extra) => {
if (!hostId || !rule?.id) return null
const id = String(rule.id)
setBusy({ id, op })
try {
const body = { op, hostId, id, ...(extra || {}) }
const data = await api('POST', forwardApiPath('/action'), body)
if (!mountedRef.current) return null
setRowError(id, '')
if (!applyRows(data)) void refresh({ silent: true })
if (data?.forward) notifyPortShift(data.forward)
return data
} catch (failure) {
if (!mountedRef.current) return null
setRowError(id, errorMessage(failure))
void refresh({ silent: true })
return null
} finally {
if (mountedRef.current) setBusy(null)
}
}, [hostId, applyRows, notifyPortShift, refresh, setRowError])
const toggleRule = useCallback((rule) => {
const running = rule?.state === 'listening' || rule?.state === 'starting'
void runAction(running ? 'stop' : 'start', rule)
}, [runAction])
const retryRule = useCallback((rule) => {
void runAction('start', rule)
}, [runAction])
const removeRule = useCallback(async (rule) => {
const data = await runAction('remove', rule)
if (!data) return { ok: false, message: t('forwards.removeFailed') }
return { ok: true }
}, [runAction])
const requestRemoveRule = useCallback((rule) => {
if (!rule?.id) return
pushSshDialog({
render: SshConfirmDialog,
props: {
title: t('forwards.deleteTitle'),
body: h('p', { className: 'sshR-dialog-confirm-text' },
t('forwards.deleteBody'),
' ',
h('span', { className: 'sshR-caption' }, forwardDescription(rule))),
danger: true,
confirmLabel: t('forwards.delete'),
cancelLabel: t('common.cancel'),
onConfirm: () => removeRule(rule)
}
})
}, [removeRule])
const explainCopyUnavailable = useCallback(() => {
showToast(t('forwards.copyUnavailable'), 'warn')
}, [showToast])
const updateAutoStart = useCallback((rule, next) => {
void runAction('update', rule, { patch: { autoStart: Boolean(next) } })
}, [runAction])
const copyRuleAddress = useCallback(async (rule) => {
const address = forwardAccessAddress(rule)
if (!address) return
const ok = await copyText(address, { silent: true })
showToast(ok ? t('forwards.copied') : t('forwards.copyFailed'), ok ? 'success' : 'error')
}, [showToast])
const openRule = useCallback((rule) => {
const port = forwardBoundPort(rule)
if (rule?.direction !== 'local' || !port) return
try {
window.open(`http://127.0.0.1:${port}`, '_blank', 'noopener')
} catch (failure) {
}
}, [])
const saveRule = useCallback(async (rule, draft) => {
const patch = forwardPatchOf(draft)
const editing = Boolean(rule?.id)
const patchBody = editing
? { op: 'update', hostId, id: rule.id, patch }
: { op: 'add', hostId, ...patch }
const live = editing && (rule.state === 'listening' || rule.state === 'starting')
const bounce = live && forwardRuntimeChanged(rule, patch)
if (bounce) setEditor(null)
try {
const data = await api('POST', forwardApiPath('/action'), patchBody)
if (mountedRef.current) {
if (!applyRows(data)) void refresh({ silent: true })
if (data?.forward) notifyPortShift(data.forward)
}
return { closed: bounce }
} catch (failure) {
if (!bounce) throw failure
if (mountedRef.current) {
setRowError(rule.id, errorMessage(failure))
void refresh({ silent: true })
}
return { closed: true, error: errorMessage(failure) }
}
}, [hostId, applyRows, notifyPortShift, refresh, setRowError])
const startEditor = (mode, rule) => setEditor({ mode, rule: rule || null })
const closeEditor = () => setEditor(null)
const header = h('div', { className: 'sshR-section-head' },
h('h3', null, t('forwards.title')),
h('span', { className: 'sshR-caption' }, t('forwards.count', { count: rows.length })),
h('div', { className: 'sshR-row' },
h(Btn, {
kind: 'ghost',
size: 'sm',
icon: h(Icon, { name: 'rotate', size: 14 }),
title: t('forwards.refresh'),
'aria-label': t('forwards.refresh'),
disabled: loading,
onClick: () => void refresh()
}),
h(Btn, {
kind: 'primary',
size: 'sm',
icon: h(Icon, { name: 'plus', size: 14 }),
disabled: Boolean(editor),
onClick: () => startEditor('add', null)
}, t('forwards.add'))
)
)
const body = !hostId
? null
: loading && rows.length === 0 && !loadError
? h('div', { className: 'sshR-ports-loading' }, h(Spinner, { size: 14 }), h('span', { className: 'sshR-caption' }, t('common.loading')))
: loadError
? h(ErrorRow, {
message: t('forwards.loadFailed'),
detail: loadError,
onRetry: () => void refresh()
})
: rows.length === 0
? h(EmptyState, {
title: t('forwards.empty'),
hint: online ? undefined : t('forwards.offline'),
action: h(Btn, { kind: 'primary', size: 'sm', onClick: () => startEditor('add', null) }, t('forwards.emptyAction'))
})
: h('div', { className: 'sshR-ports-list' },
rows.map((row, index) => h(ForwardRule, {
key: row.id || `row-${index}`,
row,
busy: Boolean(busy && busy.id === row.id),
busyOp: busy && busy.id === row.id ? busy.op : '',
error: rowErrors[row.id] || '',
onToggle: toggleRule,
onRetry: retryRule,
onEdit: (rule) => startEditor('edit', rule),
onRemove: requestRemoveRule,
onAutoStart: updateAutoStart,
onCopy: copyRuleAddress,
onCopyUnavailable: explainCopyUnavailable,
onOpen: openRule,
onDismissError: () => setRowError(row.id, '')
}))
)
return h('div', { className: 'sshR-stack sshR-ports' },
header,
rows.length > 0 ? h('p', { className: 'sshR-ports-note' }, t('forwards.localOnly')) : null,
h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' }, toast ? toast.text : ''),
toast ? h('div', { className: 'sshR-ports-toast', 'data-tone': toast.tone, 'aria-hidden': 'true' },
h(Icon, { name: toast.tone === 'error' ? 'alert' : (toast.tone === 'success' ? 'check' : 'info'), size: 14 }),
h('span', { className: 'sshR-truncate' }, toast.text)
) : null,
body,
editor ? h(ForwardEditor, {
key: editor.mode === 'edit' && editor.rule ? `edit-${editor.rule.id}` : 'add',
hostId,
rule: editor.rule,
online,
onClose: closeEditor,
onSave: saveRule
}) : null
)
}
function RemoteDialog({ onClose, onCreated, openPanel, openNativeWorkspace, mode = 'wizard', onManaged }) {
const deviceManagement = mode === 'device-management'
const previous = deviceManagement ? null : pausedWizard
const [step, setStep] = useState(previous?.step || (deviceManagement ? 'settings' : 'device'))
const [hosts, setHosts] = useState([])
const [workspaces, setWorkspaces] = useState([])
const [settings, setSettings] = useState(null)
const [aliases, setAliases] = useState([])
const [discovery, setDiscovery] = useState({
wsl: { available: false, distros: [], error: '', loading: true },
docker: { available: false, containers: [], error: '', loading: true }
})
const [dockerOpen, setDockerOpen] = useState(false)
const [dockerQuery, setDockerQuery] = useState('')
const [dockerLoading, setDockerLoading] = useState(false)
const [query, setQuery] = useState(previous?.query || '')
const [form, setForm] = useState(previous?.form || emptyConnectForm())
const [editingId, setEditingId] = useState(previous?.editingId || '')
const [errors, setErrors] = useState({})
const [showPassword, setShowPassword] = useState(false)
const [advanced, setAdvanced] = useState(false)
const [importOpen, setImportOpen] = useState(false)
const [importQuery, setImportQuery] = useState('')
const [selectedAlias, setSelectedAlias] = useState(previous?.selectedAlias || '')
const [aliasesLoading, setAliasesLoading] = useState(false)
const [aliasesError, setAliasesError] = useState('')
const [phases, setPhases] = useState([])
const [checks, setChecks] = useState([])
const [connectLog, setConnectLog] = useState('')
const [busy, setBusy] = useState(false)
const [error, setError] = useState('')
const [dirHostId, setDirHostId] = useState(previous?.dirHostId || '')
const [remotePath, setRemotePath] = useState(previous?.remotePath || '~')
const [deviceName, setDeviceName] = useState(previous?.deviceName || '')
const [renameState, setRenameState] = useState('idle')
const [openingId, setOpeningId] = useState('')
const [browseRequest, setBrowseRequest] = useState(null)
const [logOpen, setLogOpen] = useState(false)
const [leaveConfirm, setLeaveConfirm] = useState(false)
const [cancelled, setCancelled] = useState(false)
const [pasteInfo, setPasteInfo] = useState(null)
const [connectStartedAt, setConnectStartedAt] = useState(0)
const [dirReady, setDirReady] = useState(false)
const [clock, setClock] = useState(Date.now())
const keyFileRef = useRef(null)
const dockerRef = useRef(null)
const importButtonRef = useRef(null)
const probeToken = useRef(0)
const bg = useBackgroundFlow()
useBackendPlatform()
const titleIdRef = useRef('')
const descIdRef = useRef('')
if (!titleIdRef.current) titleIdRef.current = sshA11yId('sshR-remote-title')
if (!descIdRef.current) descIdRef.current = sshA11yId('sshR-remote-desc')
const a11yTitleId = titleIdRef.current
const a11yDescId = descIdRef.current
const wizardRef = useSshModalA11y(true)
const load = useCallback(async () => {
setAliasesLoading(true)
try {
const [hostData, workspaceData, settingsData, aliasData, discoveryData] = await Promise.all([
api('GET', '/ssh-remote/hosts'),
api('GET', '/ssh-remote/workspaces?refresh=0'),
api('GET', '/ssh-remote/settings'),
api('GET', '/ssh-remote/ssh-config').catch((err) => ({ aliases: [], error: errorMessage(err) })),
api('GET', '/ssh-remote/discover').catch(() => null)
])
setHosts(hostData.hosts || [])
setWorkspaces(workspaceData.workspaces || [])
setSettings(settingsData.settings || null)
setAliases(aliasData.aliases || [])
setAliasesError(aliasData.error || '')
if (discoveryData?.ok) {
setBackendPlatform(discoveryData.platform)
setDiscovery({
wsl: {
available: Boolean(discoveryData.wsl?.available),
distros: discoveryData.wsl?.distros || [],
error: discoveryData.wsl?.error || '',
loading: false
},
docker: {
available: Boolean(discoveryData.docker?.available),
containers: discoveryData.docker?.containers || [],
error: discoveryData.docker?.error || '',
loading: false
}
})
}
} catch (err) {
setError(errorMessage(err))
} finally {
setAliasesLoading(false)
}
}, [])
useEffect(() => { void load() }, [load])
const [hostKeyConfirm, setHostKeyConfirm] = useState(null)
const [hostKeyBusy, setHostKeyBusy] = useState(false)
useEffect(() => {
if (!dockerOpen) return undefined
const onPointerDown = (event) => {
if (dockerRef.current && !dockerRef.current.contains(event.target)) setDockerOpen(false)
}
document.addEventListener('mousedown', onPointerDown)
return () => document.removeEventListener('mousedown', onPointerDown)
}, [dockerOpen])
useEffect(() => {
if (!importOpen) return undefined
const onPointerDown = (event) => {
if (event.target instanceof Element && event.target.closest('[data-rem-popover="true"]')) return
if (importButtonRef.current && !importButtonRef.current.contains(event.target)) setImportOpen(false)
}
document.addEventListener('mousedown', onPointerDown)
return () => document.removeEventListener('mousedown', onPointerDown)
}, [importOpen])
useEffect(() => {
if (step !== 'connecting') return undefined
const timer = setInterval(() => setClock(Date.now()), 1000)
return () => clearInterval(timer)
}, [step])
useEffect(() => {
if (previous) {
setPausedWizard(null)
return
}
if (deviceManagement) {
const resume = dialogResumeFlow
dialogResumeFlow = false
const snapshot = backgroundFlow.snapshot
if (resume && (snapshot.phase === 'running' || snapshot.phase === 'failed' || snapshot.phase === 'done')) {
backgroundFlow.restore()
setStep('connecting')
setConnectStartedAt(snapshot.startedAt || Date.now())
}
return
}
backgroundFlow.restore()
const snapshot = backgroundFlow.snapshot
if (snapshot.phase === 'running' || snapshot.phase === 'failed') {
setStep('connecting')
setConnectStartedAt(snapshot.startedAt || Date.now())
}
if (snapshot.phase === 'done' && snapshot.kind === 'prepare') {
setEditingId(snapshot.hostId)
setDirHostId(snapshot.hostId)
setRemotePath(snapshot.path || '~')
setStep('directory')
}
if (snapshot.phase === 'done' && snapshot.kind === 'create') {
backgroundFlow.reset()
}
}, [])
useEffect(() => {
const onKey = (event) => {
if (event.key !== 'Escape') return
if (sshDialogStack.length > 0) return
if (leaveConfirm) { setLeaveConfirm(false); return }
if (importOpen) { setImportOpen(false); return }
if (dockerOpen) { setDockerOpen(false); return }
const phase = backgroundFlow.snapshot.phase
if (step === 'connecting' && (busy || phase === 'running' || phase === 'confirm-install')) {
setLeaveConfirm(true)
return
}
if (phase === 'running' || phase === 'failed') backgroundFlow.minimize()
onClose()
}
window.addEventListener('keydown', onKey)
return () => window.removeEventListener('keydown', onKey)
}, [onClose, leaveConfirm, importOpen, dockerOpen, step, busy])
useEffect(() => {
if (!bg.hostId || hosts.length === 0) return
const host = hosts.find((row) => row.id === bg.hostId)
if (!host) return
setEditingId((current) => current || host.id)
setForm((current) => (current.host ? current : hostToForm(host)))
}, [bg.hostId, hosts])
const sortWorkspaces = (rows) => [...rows].sort((a, b) => {
const left = String(a.lastOpenedAt || a.updatedAt || '')
const right = String(b.lastOpenedAt || b.updatedAt || '')
return right.localeCompare(left)
})
const workspacesFor = (hostId) => sortWorkspaces(workspaces.filter((row) => row.hostId === hostId))
const hostOf = (hostId) => hosts.find((row) => row.id === hostId) || null
const finishCreate = useCallback((workspace) => {
backgroundFlow.reset()
if (!workspace) {
onClose()
return
}
onCreated?.(workspace)
const opened = workspace.nativeWorkspaceId ? openNativeWorkspace?.(workspace.nativeWorkspaceId) : false
onClose()
if (!opened) openPanel?.()
}, [onClose, onCreated, openPanel, openNativeWorkspace])
useEffect(() => {
if (bg.phase !== 'done') return
if (bg.kind === 'prepare' && step === 'connecting') {
if (deviceManagement) {
if (!editingId || bg.hostId !== editingId) return
const managed = hostOf(bg.hostId)
backgroundFlow.reset()
onManaged?.(managed)
onClose()
return
}
setEditingId(bg.hostId)
setDirHostId(bg.hostId)
setRemotePath(bg.path || '~')
setStep('directory')
return
}
if (bg.kind === 'create' && step === 'connecting') finishCreate(bg.workspace)
}, [bg.phase, bg.kind, bg.startedAt, bg.workspace, step, finishCreate, deviceManagement, editingId, onManaged, onClose])
useEffect(() => {
if (step !== 'directory') return
const host = hostOf(dirHostId)
if (host) setDeviceName(host.name)
}, [step, dirHostId, hosts])
const update = (patch) => {
if (['host', 'port', 'username', 'privateKeyPath', 'authKind'].some((key) => key in patch)) {
setSelectedAlias('')
}
setForm((old) => ({ ...old, ...patch }))
}
const applyAlias = (alias) => {
setForm((old) => ({
...old,
name: old.name || alias.alias,
host: alias.host || alias.alias,
port: alias.port || 22,
username: alias.username || old.username,
authKind: alias.privateKeyPath ? 'key' : old.authKind,
privateKeyPath: alias.privateKeyPath || old.privateKeyPath
}))
setSelectedAlias(alias.alias)
setImportOpen(false)
setImportQuery('')
setErrors({})
}
const openHost = (host) => {
setForm(hostToForm(host))
setEditingId(host.id)
setSelectedAlias('')
setErrors({}); setError(''); setImportOpen(false)
setStep('settings')
}
const openNew = (kind = 'ssh') => {
setForm({ ...emptyConnectForm(), kind })
setEditingId('')
setDirHostId('')
setRemotePath('~')
setDeviceName('')
setSelectedAlias('')
setErrors({}); setError(''); setImportOpen(false); setAdvanced(false); setDockerOpen(false)
setStep('settings')
}
const openDiscovered = (kind, row) => {
if (kind === 'wsl') {
setForm({ ...emptyConnectForm(), kind: 'wsl', distro: row.name })
} else {
setForm({
...emptyConnectForm(),
kind: 'docker',
container: row.name,
manualContainer: row.name,
dockerMode: 'select',
image: row.image || ''
})
}
setEditingId(''); setDirHostId(''); setRemotePath('~'); setDeviceName('')
setErrors({}); setError(''); setImportOpen(false); setAdvanced(false); setDockerOpen(false)
setStep('settings')
}
const refreshDocker = useCallback(async () => {
setDockerLoading(true)
try {
const data = await api('GET', '/ssh-remote/discover?kind=docker')
setDiscovery((old) => ({
...old,
docker: {
available: Boolean(data.docker?.available),
containers: data.docker?.containers || [],
error: data.docker?.error || '',
loading: false
}
}))
} catch (err) {
setDiscovery((old) => ({
...old,
docker: { ...old.docker, error: errorMessage(err), loading: false }
}))
} finally {
setDockerLoading(false)
}
}, [])
const hostPayload = () => {
if (form.kind === 'wsl') {
return {
id: editingId || undefined,
kind: 'wsl',
name: form.name || form.distro.trim() || 'WSL',
distro: form.distro.trim(),
user: form.wslUser.trim(),
defaultPath: form.defaultPath || '~'
}
}
if (form.kind === 'docker') {
const container = (form.dockerMode === 'manual' ? form.manualContainer : form.container).trim()
return {
id: editingId || undefined,
kind: 'docker',
name: form.name || container || 'Docker',
container,
image: form.image || '',
defaultPath: form.defaultPath || '~'
}
}
const auth = form.authKind === 'agent'
? { kind: 'agent' }
: form.authKind === 'key'
? { kind: 'key', privateKeyPath: form.privateKeyPath.trim(), ...(form.passphrase ? { passphrase: form.passphrase } : {}) }
: { kind: 'password', ...(form.password ? { password: form.password } : {}) }
return {
id: editingId || undefined,
kind: 'ssh',
name: form.name || form.host.trim(),
host: form.host.trim(),
port: Number(form.port),
username: form.username.trim(),
auth,
defaultPath: form.defaultPath || '~',
hostKeyMode: form.hostKeyMode || 'accept-new',
assetInstallMode: form.assetInstallMode || 'local-download-upload'
}
}
const fieldCheck = {
host: (value) => (String(value).trim() ? '' : t('z.validation.host')),
port: (value) => {
const port = Number(value)
return Number.isInteger(port) && port > 0 && port <= 65535 ? '' : t('z.validation.port')
},
username: (value) => (String(value).trim() ? '' : t('z.validation.username'))
}
const validateField = (key, value) => {
const check = fieldCheck[key]
if (!check) return
const message = check(value)
setErrors((old) => {
const next = { ...old }
if (message) next[key] = message
else delete next[key]
return next
})
}
function preflightCheckLine(row) {
const symbol = row.state === 'ok' ? '✓' : row.state === 'warn' ? '!' : row.state === 'skip' ? '-' : '✗'
return `${symbol} ${isEnglishUi() ? (row.titleEn || row.title) : row.title}`
}
const submitSettings = async () => {
setImportOpen(false)
setHostKeyConfirm(null)
const next = {}
if (form.kind === 'wsl') {
if (form.wslUser.trim() && !isValidWslUserClient(form.wslUser)) next.wslUser = t('z.wslInvalidUser')
} else if (form.kind === 'docker') {
const container = (form.dockerMode === 'manual' ? form.manualContainer : form.container).trim()
if (!container) next.container = t('z.dockerRequired')
} else {
if (!form.host.trim()) next.host = t('z.validation.host')
const port = Number(form.port)
if (!Number.isInteger(port) || port < 1 || port > 65535) next.port = t('z.validation.port')
if (!form.username.trim()) next.username = t('z.validation.username')
if (form.authKind === 'key') {
if (!form.privateKeyPath.trim()) next.privateKey = t('z.validation.key')
} else if (form.authKind === 'password' && !editingId && !form.password) {
next.password = t('z.validation.password')
}
}
setErrors(next)
if (Object.keys(next).length > 0) return
setStep('connecting'); setBusy(true); setError(''); setConnectLog(''); setConnectStartedAt(Date.now()); setCancelled(false); setChecks([])
setPhases([
{ key: 'channel', label: phaseChannelLabel(form.kind), status: 'active' },
{ key: 'identify', label: t('z.phase.identify'), status: 'pending' },
{ key: 'deploy', label: t('z.phase.deploy'), status: 'pending' }
])
const payload = hostPayload()
const token = probeToken.current + 1
probeToken.current = token
try {
const probeData = await api('POST', '/ssh-remote/hosts/test', { host: payload })
if (probeToken.current !== token) return
const probe = probeData.probe || {}
const fingerprint = probe.fingerprint
? t('z.hostKeySeen', { fingerprint: probe.fingerprint })
: ''
setConnectLog([
`${t('z.connect')} ${targetLabelFor(payload)}`,
`${probe.platform || ''} ${probe.arch || ''} · Node ${probe.node || '—'} · ${probe.latencyMs ?? '?'}ms`,
fingerprint
].filter(Boolean).join('\n'))
setPhases((old) => old.map((row) => ({ ...row, status: 'complete' })))
let preflight = null
try {
const checked = await api('POST', '/ssh-remote/hosts/preflight', { host: payload })
preflight = checked?.preflight || null
} catch {
}
if (probeToken.current !== token) return
if (preflight) {
setChecks(preflight.checks || [])
setConnectLog((old) => `${old}${old ? '\n' : ''}${(preflight.checks || []).map((row) => preflightCheckLine(row)).join('\n')}`)
}
if (preflight && preflight.ok === false) {
const blocked = new Error(t('z.preflightBlocked'))
blocked.code = 'preflight-failed'
throw blocked
}
const existing = hosts.find((row) => {
if (row.id === editingId || kindOfrow(row) !== form.kind) return false
if (form.kind === 'wsl') {
return (String(row.distro || '').trim()) === String(payload.distro || '').trim()
&& (String(row.user || '').trim()) === String(payload.user || '').trim()
}
if (form.kind === 'docker') return String(row.container || '') === String(payload.container || '')
return row.host === payload.host
&& Number(row.port) === Number(payload.port)
&& row.username === payload.username
})
if (existing && !form.name.trim()) payload.name = existing.name
const saved = await api('POST', '/ssh-remote/hosts/save', { host: { ...payload, id: payload.id || existing?.id } })
if (probeToken.current !== token) return
const host = saved.host
setEditingId(host.id)
setDirHostId(host.id)
const recent = workspacesFor(host.id)[0]
const path = recent?.remotePath || host.defaultPath || '~'
setRemotePath(path)
setBusy(false)
void backgroundFlow.startPrepare(host, { path, probe })
} catch (err) {
if (probeToken.current !== token) return
setBusy(false)
setError(errorMessage(err))
setConnectLog((old) => `${old}${old ? '\n' : ''}${errorMessage(err)}`)
setPhases((old) => old.map((row) => (row.status === 'active' ? { ...row, status: 'failed' } : row)))
}
}
const connectSaved = (host) => {
setEditingId(host.id)
setForm(hostToForm(host))
setHostKeyConfirm(null)
setErrors({}); setError(''); setConnectLog(''); setRenameState('idle'); setChecks([])
const recent = workspacesFor(host.id)[0]
const path = recent?.remotePath || host.defaultPath || '~'
setDirHostId(host.id)
setRemotePath(path)
setStep('connecting')
setConnectStartedAt(Date.now())
setCancelled(false)
void backgroundFlow.startPrepare(host, { path })
}
const createWorkspace = () => {
if (!dirHostId || connecting || bg.phase === 'running') return
const host = hostOf(dirHostId)
const path = String(remotePath || '~').trim() || '~'
const existing = workspaces.find((row) => row.hostId === dirHostId && row.remotePath === path)
if (existing) {
void openExisting(existing)
return
}
setError('')
setStep('connecting')
setConnectStartedAt(Date.now())
setCancelled(false)
void backgroundFlow.startCreate({
hostId: dirHostId,
host,
targetKind: host ? kindOfrow(host) : 'ssh',
path,
name: '',
device: host ? targetLabelFor(host) : deviceLabel,
syncCredentials: settings ? settings.syncCredentials !== false : true,
createIfMissing: settings ? settings.createIfMissing !== false : true
})
}
const openExisting = async (workspace) => {
setOpeningId(workspace.id)
setError('')
try {
const data = await api('POST', '/ssh-remote/workspaces/open', { id: workspace.id })
const ws = data.workspace || workspace
const opened = ws.nativeWorkspaceId ? openNativeWorkspace?.(ws.nativeWorkspaceId) : false
if (!opened) {
setError(t('z.openFailed'))
return
}
onCreated?.(ws)
onClose()
void api('GET', `/ssh-remote/workspaces/status?id=${encodeURIComponent(ws.id)}`)
.then((data) => {
if (data?.ok && data.status?.state !== 'running') {
return api('POST', '/ssh-remote/workspaces/action', { op: 'start', id: ws.id })
}
return null
})
.catch(() => {})
} catch (err) {
setError(errorMessage(err))
} finally {
setOpeningId('')
}
}
const retryConnection = () => {
const snapshot = backgroundFlow.snapshot
const wasIdle = snapshot.phase === 'idle'
const kind = snapshot.kind
backgroundFlow.reset()
setError(''); setConnectLog(''); setCancelled(false); setConnectStartedAt(Date.now()); setChecks([])
setHostKeyConfirm((old) => (old && old.status === 'accepted' ? old : null))
if (wasIdle) {
void submitSettings()
return
}
if (kind === 'create' && dirHostId) {
createWorkspace()
return
}
const host = editingId ? hostOf(editingId) : null
if (host) {
void backgroundFlow.startPrepare(host, { path: remotePath })
return
}
setStep('settings')
}
const pendingAddressRows = (host) => {
const rows = []
for (const route of Array.isArray(host?.routes) ? host.routes : []) {
const value = String(route?.host ?? '').trim()
if (value) rows.push({ host: value, port: Number(route?.port) || 22 })
}
const value = String(host?.host ?? '').trim()
if (value) rows.push({ host: value, port: Number(host?.port) || 22 })
return rows
}
const pendingEntryForDevice = (entries) => {
const deviceId = editingId || bg.hostId || ''
const named = entries.find((entry) => Array.isArray(entry.hosts)
&& entry.hosts.some((row) => String(row?.id || '') === deviceId))
if (named) return named
const host = editingId ? hostOf(editingId) : null
const rows = host
? pendingAddressRows(host)
: form.kind === 'ssh' && String(form.host || '').trim()
? [{ host: String(form.host).trim(), port: Number(form.port) || 22 }]
: []
if (!deviceId && rows.length === 0) return null
return entries.find((entry) => rows.some((row) => (
String(entry?.host ?? '').trim().toLowerCase() === row.host.toLowerCase()
&& (Number(entry?.port) || 0) === row.port
))) || null
}
const trustHostKey = async () => {
if (hostKeyBusy) return
setHostKeyBusy(true)
let fingerprints = null
try {
const pendingData = await api('GET', '/ssh-remote/known-hosts/pending')
const entries = Array.isArray(pendingData?.entries) ? pendingData.entries : []
const entry = pendingEntryForDevice(entries)
const hostKey = entry ? String(entry.hostKey || '').trim() : ''
if (!hostKey) {
setHostKeyConfirm({ status: 'no-evidence' })
return
}
fingerprints = {
address: String(entry.address || hostKey),
presented: String(entry.presented || ''),
expected: String(entry.expected || ''),
algorithm: String(entry.algorithm || '')
}
setHostKeyConfirm({ status: 'pending', ...fingerprints })
const data = await api('POST', '/ssh-remote/known-hosts/confirm', { hostKey })
const mode = String(data?.mode || 'accept-new')
const forgotten = data?.forgotten === true
if (mode === 'accept-new' && forgotten) {
retryConnection()
setHostKeyConfirm({ status: 'accepted', ...fingerprints })
return
}
setHostKeyConfirm({
status: mode === 'verify' || mode === 'off' ? mode : 'error',
...fingerprints
})
} catch (err) {
setHostKeyConfirm({
status: String(err?.code || '') === 'known-host-not-found' ? 'not-found' : 'error',
message: errorMessage(err),
...(fingerprints || {})
})
} finally {
setHostKeyBusy(false)
}
}
const backToConfig = () => {
probeToken.current += 1
const wasCreate = backgroundFlow.snapshot.kind === 'create'
backgroundFlow.reset()
setBusy(false); setCancelled(false)
setError(''); setConnectLog('')
setHostKeyConfirm(null)
if (wasCreate) {
setStep('directory')
return
}
const host = editingId ? hostOf(editingId) : null
if (host) setForm(hostToForm(host))
setStep('settings')
}
const minimizeFlow = () => {
backgroundFlow.minimize()
onClose()
}
const minimizeWizard = () => {
const snapshot = backgroundFlow.snapshot
if (snapshot.phase === 'running' || snapshot.phase === 'failed') {
minimizeFlow()
return
}
setPausedWizard({
step,
form,
editingId,
dirHostId,
remotePath,
query,
deviceName,
device: wizardName
})
onClose()
}
const closeOrMinimize = () => {
const phase = backgroundFlow.snapshot.phase
if (step === 'connecting' && (busy || phase === 'running' || phase === 'confirm-install')) {
setLeaveConfirm(true)
return
}
if (phase === 'running' || phase === 'failed') minimizeFlow()
else onClose()
}
const cancelAttempt = () => {
probeToken.current += 1
const snapshot = backgroundFlow.snapshot
if (snapshot.phase === 'running' && snapshot.kind === 'create') {
minimizeFlow()
return
}
backgroundFlow.reset()
setBusy(false); setError(''); setConnectLog(''); setPhases([]); setChecks([])
if (deviceManagement) {
onClose()
return
}
setCancelled(true)
}
const stopAndClose = () => {
cancelAttempt()
onClose()
}
const saveRename = async () => {
const host = hostOf(dirHostId)
const name = deviceName.trim()
if (!host || !name || name === host.name) return
setRenameState('saving')
try {
const data = await api('POST', '/ssh-remote/hosts/rename', { id: dirHostId, name })
setHosts((old) => old.map((row) => (row.id === data.host.id ? data.host : row)))
setRenameState('saved')
} catch {
setRenameState('failed')
}
}
const needle = query.trim().toLowerCase()
const matches = (...parts) => !needle || parts.filter(Boolean).join(' ').toLowerCase().includes(needle)
const filteredHosts = visibleHosts(hosts).filter((host) => matches(host.name, host.host, host.username, host.distro, host.user, host.container, host.image))
const filteredAliases = aliases.filter((alias) => matches(alias.alias, alias.host, alias.username))
const filteredDistros = (supportsWsl() ? discovery.wsl.distros || [] : []).filter((row) => matches(row.name))
const filteredContainers = (discovery.docker.containers || []).filter((row) => matches(row.name, row.id, row.image))
const activeHost = hostOf(dirHostId) || (editingId ? hostOf(editingId) : null)
const activeKind = activeHost ? kindOfrow(activeHost) : kindOfrow(form)
const deviceLabel = activeHost ? targetLabelFor(activeHost) : targetLabelFor(form)
const flowIdle = bg.phase === 'idle'
const displayPhases = flowIdle ? phases : bg.phases
const displayLines = flowIdle ? connectLog : bg.lines.join('\n')
const displayError = flowIdle ? error : (bg.error || error)
const displayErrorReason = flowIdle ? '' : (bg.errorReason || '')
const displayErrorHint = flowIdle ? '' : (bg.errorHint || '')
const displayErrorStage = flowIdle ? '' : errorStageLabel(bg.errorStage)
const displayErrorAction = flowIdle ? '' : errorActionLabel(bg.errorAction)
const deployActive = displayPhases.some((row) => row.key === 'deploy' && row.status === 'active')
const createActive = displayPhases.some((row) => row.key === 'create' && row.status === 'active')
const wizardName = activeHost?.name || form.name || deviceLabel
const previewTarget = (kind, row) => {
if (kind === 'wsl') return String(row.distro ?? row.wslDistro ?? '').trim() || null
if (kind === 'docker') return String(row.dockerMode === 'manual' ? row.manualContainer : (row.container || row.manualContainer) || '').trim() || null
return row.host ? `${row.username || 'user'}@${row.host}:${row.port || 22}` : null
}
const header = step === 'device'
? { title: t('z.title.device'), desc: t('z.desc.device') }
: step === 'settings'
? deviceManagement
? { title: t('z.settings.newConnection'), desc: '' }
: { title: t('z.title.settings'), preview: previewTarget(activeKind, form), kind: activeKind }
: step === 'directory'
? { title: t('z.title.directory'), desc: t('z.desc.directory', { method: wizardName }), kind: activeKind }
: {
title: t('z.title.connecting'),
kind: bg.phase === 'idle' ? activeKind : (bg.targetKind || activeKind),
desc: cancelled
? t('z.cancelled')
: displayError
? t('z.desc.failed')
: bg.phase === 'done'
? t('z.connectedTo', { device: wizardName })
: t('z.connectingVia', { method: kindLabel(bg.phase === 'idle' ? activeKind : (bg.targetKind || activeKind)) })
}
useEffect(() => {
if (!importOpen) return undefined
setImportOpen(false)
void openImportDialog({ mode: 'add' })
.then((outcome) => {
if (!outcome) return
if (typeof onManaged === 'function') onManaged(null)
else if (typeof onClose === 'function') onClose()
})
.catch(() => {})
return undefined
}, [importOpen, onManaged, onClose])
const importMenuNode = null
let body = null
if (step === 'device') {
body = h('div', { className: 'rem-step-device' },
h('div', { className: 'rem-search-wrap' },
h('span', { className: 'rem-search-icon' }, h(Icon, { name: 'search', size: 16 })),
h('input', {
type: 'search',
className: 'rem-input rem-search-input',
autoFocus: true,
'data-autofocus': 'true',
placeholder: t('z.search'),
'aria-label': t('z.search'),
value: query,
onChange: (event) => setQuery(event.target.value)
})
),
h('div', {
className: 'rem-scroll',
onKeyDown: (event) => {
if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
const buttons = Array.from(event.currentTarget.querySelectorAll('button:not(:disabled)'))
if (buttons.length === 0) return
const index = buttons.indexOf(document.activeElement)
const next = (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
buttons[next]?.focus()
event.preventDefault()
}
},
filteredHosts.length > 0
? h('section', { key: 'hosts', 'aria-label': t('z.saved') },
h('p', { className: 'rem-section-title' }, t('z.saved')),
filteredHosts.map((host) => {
const rows = workspacesFor(host.id)
const online = rows.some((row) => row.status?.state === 'running')
return h('div', { key: host.id, className: 'rem-device-item', 'data-remote-source-server-id': host.id },
h('button', {
type: 'button',
className: 'rem-device',
title: `${t('z.connect')} ${targetLabelFor(host)}`,
onClick: () => connectSaved(host)
},
h('span', { className: `rem-device-icon rem-device-icon-${kindOfrow(host)}` }, h(Icon, { name: kindIconName(kindOfrow(host)), size: 16 })),
h('span', { className: 'rem-device-main' },
h('span', { className: 'rem-device-name' }, host.name),
h('span', { className: 'rem-device-desc' }, targetLabelFor(host))
),
h(StatusBadge, { tone: online ? 'success' : 'neutral' }, online ? t('z.status.connected') : t('z.status.offline'))
),
rows.length > 0
? h('div', { className: 'rem-chips' }, rows.slice(0, 3).map((row) => h('button', {
key: row.id,
type: 'button',
className: 'rem-chip',
title: row.remotePath,
disabled: Boolean(openingId),
onClick: () => void openExisting(row)
},
openingId === row.id ? h(Spinner, { className: 'rem-spin' }) : h(Icon, { name: 'folder', size: 12 }),
h('span', null, row.remotePath)
)))
: null
)
})
)
: null,
filteredAliases.length > 0
? h('section', { key: 'aliases', 'aria-label': t('z.sshHosts') },
h('p', { className: 'rem-section-title' }, t('z.sshHosts'), h('span', { className: 'rem-section-mono' }, '~/.ssh/config')),
filteredAliases.map((alias) => h('button', {
key: alias.alias,
type: 'button',
className: 'rem-device',
onClick: () => { applyAlias(alias); setStep('settings') }
},
h('span', { className: 'rem-device-icon rem-device-icon-ssh' }, h(Icon, { name: 'server', size: 16 })),
h('span', { className: 'rem-device-main' },
h('span', { className: 'rem-device-name' }, alias.alias),
h('span', { className: 'rem-device-desc' }, `${alias.username ? `${alias.username}@` : ''}${alias.host || alias.alias}${alias.port ? `:${alias.port}` : ''}`)
)
))
)
: null,
filteredDistros.length > 0
? h('section', { key: 'wsl', 'aria-label': t('z.wslSection') },
h('p', { className: 'rem-section-title' }, t('z.wslSection')),
filteredDistros.map((row) => h('button', {
key: row.name,
type: 'button',
className: 'rem-device',
onClick: () => openDiscovered('wsl', row)
},
h('span', { className: 'rem-device-icon rem-device-icon-wsl' }, h(Icon, { name: 'squareTerminal', size: 16 })),
h('span', { className: 'rem-device-main' },
h('span', { className: 'rem-device-name' }, row.name),
h('span', { className: 'rem-device-desc' }, t('z.wslDesc'))
)
))
)
: null,
filteredContainers.length > 0
? h('section', { key: 'docker', 'aria-label': t('z.dockerSection') },
h('p', { className: 'rem-section-title' }, t('z.dockerSection')),
filteredContainers.map((row) => h('button', {
key: row.id,
type: 'button',
className: 'rem-device',
onClick: () => openDiscovered('docker', row)
},
h('span', { className: 'rem-device-icon rem-device-icon-docker' }, h(Icon, { name: 'box', size: 16 })),
h('span', { className: 'rem-device-main' },
h('span', { className: 'rem-device-name' }, row.name),
h('span', { className: 'rem-device-desc' }, row.image)
)
))
)
: null,
discovery.wsl.loading || discovery.docker.loading
? h('p', { key: 'discovering', role: 'status', className: 'rem-section-title', style: { margin: 0 } }, t('common.loading'))
: null,
filteredHosts.length === 0 && filteredAliases.length === 0
&& filteredDistros.length === 0 && filteredContainers.length === 0
&& !discovery.wsl.loading && !discovery.docker.loading
? h('p', { key: 'empty', className: 'rem-section-title', style: { margin: 0 } }, t('z.empty'))
: null,
discovery.wsl.error || discovery.docker.error
? h('p', { key: 'discover-error', role: 'status', className: 'rem-hint', style: { margin: 0, color: 'var(--rem-warning-fg)' } }, t('z.optionsLoadFailed'))
: null,
h('div', { key: 'new', className: 'rem-new-row' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-outline',
'data-testid': 'remote-kind-ssh',
onClick: () => openNew('ssh')
},
h(Icon, { name: 'plus', size: 14 }),
t('z.newSsh')
),
supportsWsl()
? h('button', {
type: 'button',
className: 'rem-btn rem-btn-outline',
'data-testid': 'remote-kind-wsl',
onClick: () => openNew('wsl')
},
h(Icon, { name: 'plus', size: 14 }),
t('z.newWsl')
)
: null,
h('button', {
type: 'button',
className: 'rem-btn rem-btn-outline',
'data-testid': 'remote-kind-docker',
onClick: () => openNew('docker')
},
h(Icon, { name: 'plus', size: 14 }),
t('z.newDocker')
)
)
),
h('p', { className: 'rem-kbd-hint' }, t('z.keyboard'))
)
} else if (step === 'settings') {
body = h('form', {
className: 'rem-form',
noValidate: true,
onSubmit: (event) => { event.preventDefault(); void submitSettings() }
},
h('div', { className: 'rem-form-scroll' },
deviceManagement ? h('div', { className: 'rem-type-row' },
h(SegmentedControl, {
group: true,
label: t('z.typeLabel'),
value: form.kind,
disabled: busy,
options: ['ssh', ...(supportsWsl() ? ['wsl'] : []), 'docker'].map((kind) => ({
value: kind,
'data-testid': `remote-kind-${kind}`,
icon: h(Icon, { name: kindIconName(kind), size: 14 }),
label: kindLabel(kind)
})),
onChange: (kind) => { if (kind !== form.kind) openNew(kind) }
}),
form.kind === 'ssh'
? h('div', { className: 'rem-import-wrap' },
h('button', {
type: 'button',
ref: importButtonRef,
className: 'rem-import-btn',
'aria-expanded': importOpen ? 'true' : 'false',
disabled: busy || aliasesLoading || aliases.length === 0,
onClick: () => setImportOpen((old) => !old)
},
h(Icon, { name: 'gitBranch', size: 14 }),
t(aliasesLoading ? 'z.importLoading' : aliases.length === 0 ? 'z.importEmpty' : 'z.importFromConfig'),
h(Icon, { name: 'chevronDown', size: 14, className: 'rem-chev' })
)
)
: null
) : null,
deviceManagement && form.kind === 'ssh' && aliasesError
? h('div', { className: 'rem-hint rem-hint-warning', style: { margin: 0 } },
h(Icon, { name: 'alert', size: 14 }),
h('span', null, t('z.configAliasLoadFailed')))
: null,
form.kind === 'ssh'
? h('div', { className: 'rem-fields' },
selectedAlias
? h('div', { className: 'rem-alias-row' },
h('span', { className: 'rem-alias-chip' },
h(Icon, { name: 'server', size: 14 }),
h('span', null, t('z.configAliasLinked', { alias: selectedAlias })),
h('button', {
type: 'button',
title: t('z.configAliasUnlink'),
'aria-label': t('z.configAliasUnlink'),
onClick: () => setSelectedAlias('')
}, h(Icon, { name: 'x', size: 12 }))
),
h('span', { className: 'rem-alias-hint' }, t('z.configAliasLinkedHint'))
)
: null,
h('div', { className: 'rem-grid-host' },
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.host')),
h('input', {
className: `rem-input mono${errors.host ? ' invalid' : ''}`,
value: form.host,
placeholder: t('z.hostPlaceholder'),
spellCheck: false,
autoCapitalize: 'none',
autoFocus: true,
'data-autofocus': 'true',
onChange: (event) => {
setPasteInfo(null)
update({ host: event.target.value })
if (errors.host) validateField('host', event.target.value)
},
onBlur: (event) => validateField('host', event.target.value),
onPaste: (event) => {
const text = String(event.clipboardData?.getData('text') || '').trim()
const parsed = parseSshPaste(text)
if (!parsed) return
event.preventDefault()
setPasteInfo(`${parsed.username ? `${parsed.username}@` : ''}${parsed.host}${parsed.port ? `:${parsed.port}` : ''}`)
update({
host: parsed.host,
...(parsed.username ? { username: parsed.username } : {}),
...(parsed.port ? { port: parsed.port } : {})
})
}
}),
h(FieldError, { message: errors.host })
),
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.port')),
h('input', {
className: `rem-input mono${errors.port ? ' invalid' : ''}`,
value: form.port,
inputMode: 'numeric',
placeholder: '22',
onChange: (event) => {
update({ port: event.target.value })
if (errors.port) validateField('port', event.target.value)
},
onBlur: (event) => validateField('port', event.target.value)
}),
h(FieldError, { message: errors.port })
)
),
pasteInfo && !errors.host
? h('p', { className: 'rem-hint rem-hint-success' }, t('z.pasteRecognized', { target: pasteInfo }))
: null,
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.username')),
h('input', {
className: `rem-input mono${errors.username ? ' invalid' : ''}`,
value: form.username,
placeholder: t('z.usernamePlaceholder'),
spellCheck: false,
autoCapitalize: 'none',
onChange: (event) => {
update({ username: event.target.value })
if (errors.username) validateField('username', event.target.value)
},
onBlur: (event) => validateField('username', event.target.value)
}),
h(FieldError, { message: errors.username })
),
h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
h('div', { className: 'rem-auth-row' },
h('span', { className: 'sshR-fieldLabel' }, t('z.auth')),
h('div', { className: 'rem-seg' },
h('button', {
type: 'button',
'aria-pressed': form.authKind === 'password' ? 'true' : 'false',
onClick: () => update({ authKind: 'password' })
}, t('z.password')),
h('button', {
type: 'button',
'aria-pressed': form.authKind === 'key' ? 'true' : 'false',
onClick: () => update({ authKind: 'key' })
}, t('z.privateKey')),
h('button', {
type: 'button',
'aria-pressed': form.authKind === 'agent' ? 'true' : 'false',
onClick: () => update({ authKind: 'agent' })
}, t('z.authAgent'))
)
),
form.authKind === 'password'
? h('div', null,
h('div', { className: 'rem-pwd' },
h('input', {
className: `rem-input${errors.password ? ' invalid' : ''}`,
type: showPassword ? 'text' : 'password',
value: form.password,
placeholder: t('z.passwordPlaceholder'),
autoComplete: 'off',
'aria-label': t('z.password'),
onChange: (event) => update({ password: event.target.value })
}),
h('button', {
type: 'button',
className: 'rem-eye',
title: showPassword ? t('z.hidePassword') : t('z.showPassword'),
'aria-label': showPassword ? t('z.hidePassword') : t('z.showPassword'),
onClick: () => setShowPassword((old) => !old)
}, h(EyeIcon, { off: showPassword }))
),
h(FieldError, { message: errors.password })
)
: form.authKind === 'agent'
? h('p', { className: 'rem-hint' }, t('z.authAgentHint'))
: h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
h('div', null,
h('div', { className: 'rem-pwd' },
h('input', {
className: `rem-input mono${errors.privateKey ? ' invalid' : ''}`,
value: form.privateKeyPath,
placeholder: t('z.keyPlaceholder'),
spellCheck: false,
'aria-label': t('z.privateKey'),
onChange: (event) => update({ privateKeyPath: event.target.value })
}),
h('button', {
type: 'button',
className: 'rem-eye',
title: t('z.chooseKeyFile'),
onClick: () => keyFileRef.current?.click()
}, h(Icon, { name: 'file', size: 16 }))
),
h('input', {
type: 'file',
ref: keyFileRef,
style: { display: 'none' },
onChange: (event) => {
const file = event.target.files?.[0]
if (file?.path) update({ privateKeyPath: file.path })
}
}),
h(FieldError, { message: errors.privateKey })
),
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.passphrase')),
h('input', {
className: 'rem-input',
type: 'password',
value: form.passphrase,
placeholder: t('z.passphrasePlaceholder'),
autoComplete: 'off',
onChange: (event) => update({ passphrase: event.target.value })
})
)
)
),
h('div', null,
h('button', {
type: 'button',
className: 'rem-adv-toggle',
'aria-expanded': advanced ? 'true' : 'false',
onClick: () => setAdvanced((old) => !old)
},
h(Icon, { name: 'chevronRight', size: 14 }),
t('z.advanced')
),
advanced
? h('div', { className: 'rem-adv-panel' },
h('div', { className: 'rem-adv-group' },
h('span', { className: 'sshR-fieldLabel' }, t('z.assetInstallMode')),
h(SegmentedControl, {
group: true,
label: t('z.assetInstallMode'),
value: form.assetInstallMode || 'local-download-upload',
disabled: busy,
options: ['local-download-upload', 'remote-download'].map((assetMode) => ({
value: assetMode,
label: t(`z.assetInstallMode.${assetMode}`)
})),
onChange: (assetMode) => update({ assetInstallMode: assetMode })
}),
h('p', { className: 'rem-adv-desc' }, t('z.assetInstallModeDescription'))
)
)
: null
)
)
: null,
form.kind === 'wsl'
? h('div', { className: 'rem-fields' },
h('div', { className: 'rem-field' },
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.wslDistro')),
h('input', {
className: `rem-input${errors.distro ? ' invalid' : ''}`,
value: form.distro,
placeholder: t('z.wslDefaultDistro'),
list: 'rem-wsl-options',
autoFocus: true,
autoCapitalize: 'none',
spellCheck: false,
onChange: (event) => update({ distro: event.target.value })
}),
h('datalist', { id: 'rem-wsl-options' }, (discovery.wsl.distros || []).map((row) => h('option', { key: row.name, value: row.name })))
),
h('p', { className: 'rem-hint', style: { margin: 0 } },
discovery.wsl.loading
? t('z.wslLoading')
: discovery.wsl.error
? t('z.optionsLoadFailed')
: (discovery.wsl.distros || []).length > 0
? t('z.wslDetected', { count: String((discovery.wsl.distros || []).length) })
: t('z.wslNoDistros')
)
),
h('div', null,
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.wslUser')),
h('input', {
className: `rem-input${errors.wslUser ? ' invalid' : ''}`,
value: form.wslUser,
placeholder: t('z.wslDefaultUser'),
autoCapitalize: 'none',
spellCheck: false,
onChange: (event) => update({ wslUser: event.target.value })
}),
h(FieldError, { message: errors.wslUser })
),
errors.wslUser
? null
: h('p', { className: 'rem-hint', style: { margin: 0 } }, t('z.wslUserDescription')),
form.wslUser.trim().toLowerCase() === 'root'
? h('p', { className: 'rem-hint rem-hint-warning', style: { margin: 0 } }, t('z.wslRootWarning'))
: null
)
)
: null,
form.kind === 'docker'
? h('div', { className: 'rem-fields' },
h(SegmentedControl, {
group: true,
label: t('z.dockerInputMode'),
value: form.dockerMode,
options: ['select', 'manual'].map((mode) => ({
value: mode,
label: t(mode === 'select' ? 'z.dockerInputSelect' : 'z.dockerInputManual')
})),
onChange: (mode) => update({ dockerMode: mode, container: '', manualContainer: '', image: '' })
}),
form.dockerMode === 'select'
? h('div', { ref: dockerRef, className: 'rem-docker-picker' },
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.dockerContainer')),
h('button', {
type: 'button',
className: `rem-input as-button docker-trigger${errors.container ? ' invalid' : ''}`,
'aria-expanded': dockerOpen ? 'true' : 'false',
disabled: busy,
onClick: () => {
const next = !dockerOpen
setDockerOpen(next)
if (next) void refreshDocker()
}
},
h('span', { className: 'rem-truncate' + (form.container ? '' : ' muted') },
form.container || ((discovery.docker.loading || dockerLoading) ? t('z.dockerLoading') : t('z.dockerSelectContainer'))
),
(discovery.docker.loading || dockerLoading)
? h(Spinner, { className: 'rem-spin' })
: h(Icon, { name: 'chevronDown', size: 14 })
),
h(FieldError, { message: errors.container })
),
dockerOpen
? h('div', { className: 'rem-docker-menu' },
h('input', {
className: 'rem-input rem-docker-search',
type: 'search',
autoFocus: true,
value: dockerQuery,
placeholder: t('z.dockerSelectContainer'),
'aria-label': t('z.dockerSelectContainer'),
onChange: (event) => setDockerQuery(event.target.value)
}),
h('div', { className: 'rem-docker-list' },
(discovery.docker.loading || dockerLoading)
? h('div', { className: 'rem-docker-empty' }, h(Spinner, { className: 'rem-spin' }), h('span', null, t('z.dockerLoading')))
: null,
!(discovery.docker.loading || dockerLoading) && (discovery.docker.containers || []).length === 0
? h('div', { className: 'rem-docker-empty' }, t('z.dockerNoContainers'))
: null,
(discovery.docker.containers || [])
.filter((row) => {
const q = dockerQuery.trim().toLowerCase()
return !q || [row.name, row.id, row.image].join(' ').toLowerCase().includes(q)
})
.map((row) => h('button', {
key: row.id,
type: 'button',
className: 'rem-docker-item',
'data-selected': row.name === form.container ? 'true' : 'false',
onClick: () => {
update({ container: row.name, manualContainer: '', image: row.image || '', dockerMode: 'select' })
setDockerOpen(false)
setDockerQuery('')
}
},
h(Icon, { name: 'box', size: 14 }),
h('span', { className: 'rem-docker-item-name' }, row.name),
row.name === form.container ? h(Icon, { name: 'check', size: 14 }) : null
))
)
)
: null,
!(discovery.docker.loading || dockerLoading)
? (!discovery.docker.available || discovery.docker.error
? h('p', { className: 'rem-hint rem-hint-warning', style: { margin: 0 } }, t('z.dockerUnavailable'))
: (discovery.docker.containers || []).length === 0
? h('p', { className: 'rem-hint', style: { margin: 0 } }, t('z.dockerNoContainers'))
: null)
: null
)
: h('div', null,
h('label', { className: 'rem-field' },
h('span', { className: 'sshR-fieldLabel' }, t('z.dockerContainer')),
h('input', {
className: `rem-input${errors.container ? ' invalid' : ''}`,
value: form.manualContainer,
placeholder: t('z.dockerContainerPlaceholder'),
autoFocus: true,
onChange: (event) => update({ container: '', manualContainer: event.target.value, image: '' })
}),
h(FieldError, { message: errors.container })
),
!errors.container && !form.manualContainer.trim()
? h('p', { className: 'rem-hint', style: { margin: 0 } }, t('z.dockerManualHint'))
: null
)
)
: null
),
h('div', { className: `rem-form-foot${deviceManagement ? ' end' : ''}` },
deviceManagement
? h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost h9',
onClick: onClose,
disabled: busy
}, t('common.cancel'))
: h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost h9',
onClick: () => { setStep('device'); setImportOpen(false); setDockerOpen(false); setErrors({}); setError('') }
},
h(Icon, { name: 'chevronLeft', size: 16 }),
t('z.backToList')
),
h('button', { type: 'submit', className: 'rem-btn rem-btn-default h9', disabled: busy },
busy ? h(Spinner, { className: 'rem-spin' }) : null,
busy ? t('z.connecting') : deviceManagement ? t('z.settings.addAndConnect') : t('z.startConnection')
)
)
)
} else if (step === 'connecting') {
const failed = Boolean(displayError) || bg.phase === 'failed'
const firstError = checks.find((row) => row.state === 'error')
const blockedHint = firstError ? checkText(firstError, 'hint') : ''
const done = bg.phase === 'done'
const confirmPending = bg.phase === 'confirm-install'
const statusTone = failed ? 'danger' : (done ? 'success' : (cancelled ? 'neutral' : 'progress'))
const statusText = failed ? t('z.status.failed')
: done ? t('z.status.connected')
: cancelled ? t('z.cancelled')
: t('z.status.connecting')
const logLines = String(displayLines || '').split('\n').map((line) => line.trim()).filter(Boolean)
const tags = parseStageTags(logLines)
const connectKind = bg.phase === 'idle' ? activeKind : (bg.targetKind || activeKind)
const confirm = bg.confirm || null
const hostKeyTexts = {
pending: { title: 'knownHosts.pending.title' },
accepted: { title: 'knownHosts.confirmed', note: 'knownHosts.confirm.wizardReconnecting' },
verify: { title: 'knownHosts.confirmModeVerify' },
off: { title: 'knownHosts.confirmModeOff' },
'not-found': { title: 'knownHosts.notFoundRefreshed' },
'no-evidence': { title: 'knownHosts.confirm.wizardNoPending' },
error: { title: 'knownHosts.error.read' }
}
const hostKeyRows = []
if (hostKeyConfirm?.address) {
hostKeyRows.push(
h('dt', { key: 'address-label' }, t('knownHosts.columns.address')),
h('dd', { key: 'address', className: 'break' }, hostKeyConfirm.address)
)
}
if (hostKeyConfirm?.algorithm) {
hostKeyRows.push(
h('dt', { key: 'algorithm-label' }, t('knownHosts.columns.algorithm')),
h('dd', { key: 'algorithm' }, hostKeyConfirm.algorithm)
)
}
if (hostKeyConfirm?.presented) {
hostKeyRows.push(
h('dt', { key: 'presented-label' }, t('knownHosts.pending.presented')),
h('dd', { key: 'presented', className: 'break', 'data-testid': 'remote-host-key-presented' },
groupFingerprint(hostKeyConfirm.presented))
)
}
if (hostKeyConfirm?.expected) {
hostKeyRows.push(
h('dt', { key: 'expected-label' }, t('knownHosts.pending.expected')),
h('dd', { key: 'expected', className: 'break', 'data-testid': 'remote-host-key-expected' },
groupFingerprint(hostKeyConfirm.expected))
)
}
const hostKeyText = hostKeyConfirm
? hostKeyTexts[hostKeyConfirm.status] || hostKeyTexts.error
: null
const hostKeyConfirmNode = hostKeyText
? h('div', {
className: 'rem-install-card',
'data-testid': 'remote-host-key-confirm',
'data-status': hostKeyConfirm.status
},
h('p', { className: 'rem-install-title' },
h(Icon, { name: hostKeyConfirm.status === 'accepted' ? 'check' : 'alert', size: 16 }),
t(hostKeyText.title)),
hostKeyConfirm.message
? h('p', { className: 'rem-install-note', 'data-testid': 'remote-host-key-confirm-message' },
hostKeyConfirm.message)
: null,
hostKeyText.note
? h('p', { className: 'rem-install-note', 'data-testid': 'remote-host-key-confirm-note' },
t(hostKeyText.note))
: null,
hostKeyRows.length > 0 ? h('dl', { className: 'rem-install-grid' }, hostKeyRows) : null,
h('p', { className: 'rem-install-note', 'data-testid': 'remote-host-key-not-password' },
t('knownHosts.confirm.notPassword'))
)
: null
const subContext = {
tags,
kind: connectKind,
device: bg.device || wizardName,
confirmPending,
failed,
error: displayError || '',
path: bg.path || '',
now: clock
}
body = h('div', { className: 'rem-connect' },
h('div', { className: 'rem-connect-scroll' },
h('div', { className: 'rem-conn-head' },
h('div', { className: 'rem-conn-title-row' },
h('h3', { className: 'rem-conn-title' }, wizardName),
h('span', { className: `rem-badge rem-badge-${connectKind}` },
h(Icon, { name: kindIconName(connectKind), size: 12 }),
h('span', null, kindLabel(connectKind))
),
h(StatusBadge, { tone: statusTone }, statusText)
),
h('p', { className: 'rem-conn-target' }, deviceLabel)
),
h('ol', { className: 'rem-phases', 'data-testid': 'remote-connection-stages' },
displayPhases.map((row, index) => {
const rowSub = stageSubMessage(row, subContext)
const times = row.times || {}
const start = times.start || bg.startedAt || connectStartedAt
const elapsed = times.end
? Math.max(0, Math.floor((times.end - start) / 1000))
: row.status === 'active' ? Math.max(0, Math.floor((clock - start) / 1000)) : null
const percent = row.status === 'active' && row.key === 'deploy' && tags.deploy?.percent
? Number(tags.deploy.percent)
: null
return h('li', {
key: row.key,
className: 'rem-phase',
'data-status': row.status
},
index < displayPhases.length - 1 ? h('span', { className: 'rem-phase-line', 'aria-hidden': 'true' }) : null,
h('span', { className: 'rem-phase-dot' },
row.status === 'complete' ? h(Icon, { name: 'check', size: 12 })
: row.status === 'failed' ? h(Icon, { name: 'x', size: 12 })
: row.status === 'active' ? h(Spinner, { className: 'rem-spin' })
: h('span', { className: 'rem-dotmark' })
),
h('div', { className: 'rem-phase-main' },
h('div', { className: 'rem-phase-head' },
h('span', { className: 'rem-phase-title' }, row.label),
elapsed !== null ? h('span', { className: 'rem-phase-time' }, `${elapsed} s`) : null
),
rowSub ? h('p', { className: 'rem-phase-sub' }, rowSub) : null,
row.key === 'deploy' && confirmPending && confirm
? h('div', { className: 'rem-install-card' },
h('p', { className: 'rem-install-title' }, h(Icon, { name: 'alert', size: 16 }),
confirm.mode === 'update' ? t('z.install.updateTitle') : t('z.install.title')),
confirm.mode === 'update'
? h('p', { className: 'rem-install-note' }, t('z.install.updateNote', {
from: confirm.fromVersion || t('z.install.unknown'),
to: confirm.version || t('z.install.unknown')
}))
: null,
h('dl', { className: 'rem-install-grid' },
h('dt', null, t('z.install.target')),
h('dd', { className: 'mono' }, confirm.target || deviceLabel),
h('dt', null, t('z.install.version')),
h('dd', { className: 'mono' }, confirm.version || t('z.install.unknown')),
h('dt', null, t('z.install.location')),
h('dd', { className: 'mono break' }, confirm.installPath || t('z.install.unknown')),
h('dt', null, t('z.install.size')),
h('dd', { className: 'mono' }, Number.isFinite(confirm.sizeBytes) && confirm.sizeBytes
? `${(confirm.sizeBytes / 1048576).toFixed(1)} MB`
: t('z.install.unknown'))
),
h('div', { className: 'rem-install-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default rem-btn-sm',
onClick: () => backgroundFlow.confirmInstall()
}, confirm.mode === 'update' ? t('z.install.updateConfirm') : t('z.install.confirm')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary rem-btn-sm',
onClick: () => backgroundFlow.cancelInstall()
}, t('z.cancel'))
)
)
: null,
percent !== null
? h('div', { className: 'rem-progress' },
h('span', { className: 'rem-progress-text' }, `${percent}%`),
h('div', { className: 'rem-progress-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent },
h('div', { className: 'rem-progress-fill', style: { width: `${Math.max(0, Math.min(100, percent))}%` } })
)
)
: null
)
)
})
),
checks.length
? h('div', { className: 'rem-connect-checks' }, h(CheckList, { checks, testid: 'remote-preflight' }))
: null,
failed
? h('div', { className: 'rem-status-block' },
h('p', { className: 'rem-status-title' }, h(Icon, { name: 'alert', size: 16 }), t('z.status.failed')),
h('p', { className: 'rem-status-reason' }, displayError || t('z.desc.failed')),
displayErrorReason ? h('p', { className: 'rem-status-reason' }, displayErrorReason) : null,
displayErrorStage || displayErrorAction
? h('p', { className: 'rem-status-reason', 'data-testid': 'remote-error-stage' },
displayErrorStage || null,
displayErrorStage && displayErrorAction ? ' · ' : null,
displayErrorAction ? t('error.action.label', { action: displayErrorAction }) : null)
: null,
displayErrorHint || blockedHint
? h('p', { className: 'rem-status-hint', 'data-testid': 'remote-error-hint' },
h(Icon, { name: 'info', size: 14 }),
h('span', null, displayErrorHint || blockedHint))
: null,
h('details', { className: 'rem-error-details' },
h('summary', null, t('z.errorDetails')),
h('pre', { className: 'rem-pre' }, displayError || ''),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost rem-btn-sm',
onClick: () => copyDialogText(displayError)
}, t('z.copyError'))
),
h('div', { className: 'rem-status-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default rem-btn-sm',
onClick: retryConnection
}, t('z.retry')),
bg.errorCode === 'remote-host-key-changed'
? h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary rem-btn-sm',
'data-testid': 'remote-trust-host-key',
'aria-busy': hostKeyBusy ? 'true' : undefined,
disabled: hostKeyBusy,
onClick: () => void trustHostKey()
}, t('z.hostKeyTrust'))
: null,
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary rem-btn-sm',
onClick: backToConfig
}, t('z.backToConnection'))
)
)
: null,
hostKeyConfirmNode,
h('div', { className: 'rem-log' },
h('button', {
type: 'button',
className: 'rem-log-toggle',
'aria-expanded': logOpen ? 'true' : 'false',
onClick: () => setLogOpen((old) => !old)
},
h(Icon, { name: 'chevronRight', size: 14 }),
t('z.connectionLog'),
h('span', { className: 'rem-log-count' }, t('z.logLines', { count: String(logLines.length) }))
),
logOpen
? h('button', {
type: 'button',
className: 'rem-log-copy',
onClick: () => copyDialogText(displayLines)
}, t('z.copyLog') || t('job.copyLog'))
: null,
logOpen
? h('div', { className: 'rem-log-box', 'data-testid': 'remote-connection-log' },
logLines.length > 0
? logLines.map((line, index) => h('div', { key: index, className: 'rem-log-line' },
h('span', { className: 'rem-log-level' }, '[INFO]'),
h('span', null, line)
))
: h('div', { className: 'rem-log-empty' }, `[INFO] ${t('z.logEmpty')}`)
)
: null
)
),
h('div', { className: 'rem-connect-foot' },
bg.phase === 'running' || bg.phase === 'confirm-install'
? h('button', { type: 'button', className: 'rem-btn rem-btn-ghost', onClick: minimizeFlow },
h(Icon, { name: 'minus', size: 16 }),
t('z.background')
)
: h('button', { type: 'button', className: 'rem-btn rem-btn-ghost', onClick: backToConfig },
t(deviceManagement ? 'z.settings.newConnection' : 'z.backToList')
),
failed
? h('button', { type: 'button', className: 'rem-btn rem-btn-secondary', onClick: closeOrMinimize }, t('common.close'))
: cancelled
? h('button', { type: 'button', className: 'rem-btn rem-btn-secondary', onClick: retryConnection }, t('z.retry'))
: h('button', { type: 'button', className: 'rem-btn rem-btn-secondary', onClick: cancelAttempt }, t('z.cancelConnection'))
)
)
} else if (step === 'directory') {
const host = hostOf(dirHostId)
const recentPaths = [...new Set(workspacesFor(dirHostId).map((row) => row.remotePath).filter(Boolean))].slice(0, 4)
body = h('div', { className: 'rem-dir' },
h('div', { className: 'rem-dir-scroll' },
h('div', { className: 'rem-connected' },
h('div', { className: 'rem-connected-left' },
h(Icon, { name: 'check', size: 16 }),
h('span', null, t('z.status.connected')),
h('span', null, `· ${kindLabel(host ? kindOfrow(host) : (bg.targetKind || activeKind))}`),
settings ? h('span', null, `· v${effectiveDshVersion(settings)}`) : null
)
),
host
? h('div', { className: 'rem-rename' },
h('span', { className: 'rem-rename-label' }, t('z.renameDevice')),
h('input', {
className: 'rem-input',
value: deviceName,
'aria-label': t('z.renameDevice'),
onChange: (event) => { setDeviceName(event.target.value); setRenameState('idle') },
onBlur: () => void saveRename(),
onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void saveRename() } }
}),
h('span', { className: 'rem-rename-hint', role: 'status' },
renameState === 'saved' ? t('settings.saved')
: renameState === 'failed' ? t('z.renameFailed')
: renameState === 'saving' ? t('z.renameSaving')
: t('z.renameHintLong'))
)
: null,
recentPaths.length > 0
? h('div', { className: 'rem-recent' },
h('span', { className: 'rem-recent-label' }, t('z.recent')),
h('div', { className: 'rem-recent-chips' }, recentPaths.map((path) => h('button', {
key: path,
type: 'button',
className: 'rem-recent-chip',
'data-selected': path === remotePath ? 'true' : 'false',
title: path,
onClick: () => { setRemotePath(path); setBrowseRequest({ path, key: Date.now() }) }
},
h(Icon, { name: 'folder', size: 14 }),
h('span', null, path)
)))
)
: null,
h('div', { className: 'rem-browser-wrap' },
h(RemoteBrowser, {
hostId: dirHostId,
value: remotePath,
onChange: (path) => { setDirReady(false); setRemotePath(path) },
request: browseRequest,
allowMissing: settings ? settings.createIfMissing !== false : true,
onNavState: setDirReady
})
)
),
h('p', { className: 'rem-willopen', 'data-testid': 'remote-directory-selected-path' }, t('z.willOpen', { path: remotePath || '~' })),
h('div', { className: 'rem-dir-foot' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost rem-later',
onClick: () => { backgroundFlow.minimize(); onClose() }
}, t('z.chooseLater')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary big',
onClick: () => { backgroundFlow.reset(); setStep('settings') }
}, t('z.back')),
h('button', {
type: 'button',
className: 'rem-btn rem-btn-default big',
disabled: !dirHostId || !remotePath || !dirReady || connecting || bg.phase === 'running',
onClick: createWorkspace
}, t('z.openHere'))
)
)
}
const headTitles = h('div', { className: 'rem-head-titles' },
h('div', { className: 'rem-title-row' },
h('h2', { className: 'rem-title', id: a11yTitleId }, header.title),
header.kind
? h('span', { className: `rem-badge rem-badge-${header.kind}` },
h(Icon, { name: kindIconName(header.kind), size: 12 }),
h('span', null, kindLabel(header.kind))
)
: null
),
header.preview
? h('p', { className: 'rem-preview', id: a11yDescId }, header.preview)
: header.desc ? h('p', { className: 'rem-desc', id: a11yDescId }, header.desc) : null
)
const minimizableFlow = bg.phase === 'running' || bg.phase === 'failed'
const headActions = h('div', { className: 'rem-head-actions' },
!deviceManagement || minimizableFlow ? h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost rem-btn-icon',
title: t('z.minimize'),
onClick: minimizeWizard
}, h(Icon, { name: 'minus', size: 12 })) : null,
h('button', {
type: 'button',
className: 'rem-btn rem-btn-ghost rem-btn-icon',
title: t('common.close'),
onClick: closeOrMinimize
}, h(Icon, { name: 'x', size: 12 }))
)
const leaveNode = leaveConfirm
? h(Modal, {
title: t('z.leave.title'),
footer: [
h('button', {
key: 'stay',
type: 'button',
className: 'rem-btn rem-btn-outline',
autoFocus: true,
onClick: () => setLeaveConfirm(false)
}, t('common.cancel')),
h('button', {
key: 'stop',
type: 'button',
className: 'rem-btn rem-btn-default',
onClick: () => { setLeaveConfirm(false); stopAndClose() }
}, t('z.leave.confirm'))
]
},
h('p', { className: 'rem-desc', style: { margin: 0 } }, t('z.leave.desc'))
)
: null
const wizardNode = h('div', {
className: 'rem-ui rem-overlay',
onMouseDown: (event) => {
if (sshDialogStack.length > 0) return
if (event.target === event.currentTarget) closeOrMinimize()
}
},
h('div', {
ref: wizardRef,
className: 'rem-dialog',
role: 'dialog',
'aria-modal': 'true',
'aria-labelledby': a11yTitleId,
'aria-describedby': header.preview || header.desc ? a11yDescId : undefined,
'aria-busy': bg.phase === 'running' ? 'true' : undefined,
tabIndex: -1
},
h('div', { className: 'rem-body' },
h('div', { className: 'rem-head' },
h('div', { className: 'rem-head-top' },
deviceManagement ? headTitles : h(WizardSteps, { step }),
headActions
),
deviceManagement ? null : headTitles
),
step !== 'connecting' && error
? h('div', { className: 'rem-error' }, h(Icon, { name: 'alert', size: 16 }), h('span', null, error))
: null,
body
)
),
importMenuNode
)
return leaveNode ? h(React.Fragment, null, wizardNode, leaveNode) : wizardNode
}
const QUICK_RECENT_KEY = 'dsh-ssh-remote.quickRecent'
const QUICK_RECENT_LIMIT = 8
const QUICK_GROUP_ORDER = ['recent', 'devices', 'projects', 'forwards', 'commands']
const QUICK_COMMAND_ORDER = ['create', 'import', 'refresh', 'reconnect', 'knownHosts', 'settings', 'panel']
const QUICK_COMMAND_KEYWORDS = {
create: 'new create connection add device 新建 连接 添加 设备',
import: 'import sync ssh config 导入 同步 配置',
refresh: 'refresh reload polling devices 刷新 重载 设备',
reconnect: 'reconnect retry all devices 全部 重连 重新连接',
knownHosts: 'known hosts fingerprint trust 已知 主机 指纹',
settings: 'settings preferences options 设置 偏好',
panel: 'panel open sidebar 面板 打开 侧栏'
}
const QUICK_FORWARDS_TTL_MS = 30000
function quickIsEditableTarget(target) {
if (!target || typeof target !== 'object') return false
const tag = String(target.tagName || target.nodeName || '').toUpperCase()
if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
if (target.isContentEditable === true) return true
if (typeof target.closest === 'function') {
try {
return Boolean(target.closest('input, textarea, select, [contenteditable]'))
} catch (error) {
return false
}
}
return false
}
function quickRecentPush(entries, id, limit) {
const max = Number.isInteger(limit) && limit > 0 ? limit : QUICK_RECENT_LIMIT
const value = id == null ? '' : String(id)
const list = Array.isArray(entries) ? entries : []
const next = []
if (value) next.push(value)
for (const entry of list) {
const text = entry == null ? '' : String(entry)
if (!text || text === value || next.includes(text)) continue
next.push(text)
if (next.length >= max) break
}
return next.slice(0, max)
}
function quickMatchesQuery(item, query) {
const needle = String(query == null ? '' : query).trim().toLowerCase()
if (!needle) return true
if (!item || typeof item !== 'object') return false
const haystack = [item.title, item.subtitle, item.keywords]
.filter((value) => value !== undefined && value !== null && value !== '')
.map((value) => String(value).toLowerCase())
.join(' ')
if (!haystack) return false
const words = needle.split(/\s+/u).filter(Boolean)
return words.every((word) => haystack.includes(word))
}
const quickPalette = (() => {
const listeners = new Set()
const state = { open: false, returnFocus: null }
const emit = () => {
for (const listener of [...listeners]) {
try {
listener()
} catch (error) {
}
}
}
return {
get snapshot() {
return state
},
subscribe(listener) {
if (typeof listener !== 'function') return () => {}
listeners.add(listener)
return () => listeners.delete(listener)
},
open() {
if (state.open) return
state.open = true
try {
state.returnFocus = document.activeElement || null
} catch (error) {
state.returnFocus = null
}
emit()
},
close() {
if (!state.open) return
state.open = false
emit()
}
}
})()
function openQuickConnect() {
quickPalette.open()
}
function closeQuickConnect() {
quickPalette.close()
}
function quickReadRecent() {
try {
const storage = typeof window !== 'undefined' ? window.localStorage : null
if (!storage) return []
const raw = storage.getItem(QUICK_RECENT_KEY)
if (!raw) return []
const parsed = JSON.parse(raw)
if (!Array.isArray(parsed)) return []
return parsed
.filter((id) => typeof id === 'string' && Boolean(id))
.slice(0, QUICK_RECENT_LIMIT)
} catch (error) {
return []
}
}
function quickWriteRecent(list) {
try {
const storage = typeof window !== 'undefined' ? window.localStorage : null
if (!storage) return false
storage.setItem(QUICK_RECENT_KEY, JSON.stringify(Array.isArray(list) ? list.slice(0, QUICK_RECENT_LIMIT) : []))
return true
} catch (error) {
return false
}
}
function quickRemember(id) {
const next = quickRecentPush(quickReadRecent(), id, QUICK_RECENT_LIMIT)
quickWriteRecent(next)
return next
}
function quickPanelStore() {
try {
if (typeof panelStore === 'undefined' || !panelStore) return null
return panelStore
} catch (error) {
return null
}
}
function quickCurrentSnapshot() {
const store = quickPanelStore()
if (!store || typeof store.getSnapshot !== 'function') return null
try {
return store.getSnapshot()
} catch (error) {
return null
}
}
function quickSnapshotData(snapshot) {
const data = snapshot && snapshot.data
if (!data || typeof data !== 'object') return { hosts: [], workspaces: [], settings: null }
return {
hosts: Array.isArray(data.hosts) ? data.hosts : [],
workspaces: Array.isArray(data.workspaces) ? data.workspaces : [],
settings: data.settings || null
}
}
function quickHostNameOf(host) {
if (!host) return ''
return String(host.name || host.host || host.id || '')
}
function quickTargetLabel(host) {
if (!host) return ''
if (typeof targetLabelFor === 'function') {
try {
return targetLabelFor(host)
} catch (error) {
}
}
if (host.kind === 'wsl') return ['WSL', host.distro, host.user].filter(Boolean).join(' · ')
if (host.kind === 'docker') return `Docker · ${host.container || 'container'}`
const user = String(host.username || '')
const address = String(host.host || '')
const port = Number(host.port) || 22
return `${user ? `${user}@` : ''}${address}:${port}`
}
function quickPresenceOf(host, workspaces) {
if (typeof panelPresence === 'function') {
try {
const presence = panelPresence(host, workspaces)
if (presence && typeof presence === 'object') return presence
} catch (error) {
}
}
return { tone: 'idle', label: '', online: false }
}
function quickForwardBoundPort(row) {
if (typeof forwardBoundPort === 'function') {
try {
const port = forwardBoundPort(row)
if (Number.isFinite(port) && port > 0) return port
} catch (error) {
}
}
const port = Number(row && row.boundPort)
return Number.isFinite(port) && port > 0 ? port : 0
}
function quickForwardLocalPort(row) {
const port = Number(row && row.localPort)
return Number.isFinite(port) && port > 0 ? port : 0
}
function quickForwardRemotePort(row) {
const port = Number(row && row.remotePort)
return Number.isFinite(port) && port > 0 ? port : 0
}
function quickForwardAddress(row) {
if (!row) return ''
const port = quickForwardBoundPort(row)
|| (row.direction === 'remote' ? quickForwardRemotePort(row) : quickForwardLocalPort(row))
return port > 0 ? `127.0.0.1:${port}` : ''
}
function quickForwardTitle(row) {
if (!row) return ''
if (row.direction === 'remote') {
const listen = quickForwardBoundPort(row) || quickForwardRemotePort(row)
const local = quickForwardLocalPort(row)
return `-R ${listen || '?'} → ${local || '?'}`
}
const local = quickForwardBoundPort(row) || quickForwardLocalPort(row)
return `-L ${local || '?'} → ${quickForwardRemotePort(row) || '?'}`
}
function quickForwardCanOpen(row) {
return Boolean(row && row.direction !== 'remote' && quickForwardBoundPort(row) > 0)
}
function quickForwardsHostKey(hosts) {
const ids = []
for (const host of Array.isArray(hosts) ? hosts : []) {
if (host && host.id) ids.push(String(host.id))
}
return ids.sort().join('|')
}
function quickForwardsNeeded(query, hostCount) {
if (!(Number(hostCount) > 0)) return false
return String(query == null ? '' : query).trim().length > 0
}
function quickForwardsCacheHit(cache, hostKey, now, ttl) {
if (!cache || !cache.key || cache.key !== hostKey) return false
const age = Number(now) - Number(cache.at)
const maxAge = Number.isFinite(Number(ttl)) ? Number(ttl) : QUICK_FORWARDS_TTL_MS
return Number.isFinite(age) && age >= 0 && age < maxAge
}
let quickForwardsCache = { key: '', at: 0, rows: [], pending: null }
function quickLoadForwards(hosts) {
const list = Array.isArray(hosts) ? hosts.filter((host) => host && host.id) : []
if (!list.length || typeof api !== 'function') return Promise.resolve([])
const key = quickForwardsHostKey(list)
if (quickForwardsCache.key === key && quickForwardsCache.pending) return quickForwardsCache.pending
if (quickForwardsCacheHit(quickForwardsCache, key, Date.now(), QUICK_FORWARDS_TTL_MS)) {
return Promise.resolve(quickForwardsCache.rows)
}
const pending = Promise.all(list.map((host) => api('GET', `/ssh-remote/forwards?hostId=${encodeURIComponent(host.id)}`)
.then((data) => {
const rows = Array.isArray(data && data.forwards) ? data.forwards : []
return rows
.filter((row) => row && String(row.state || '') === 'listening')
.map((row) => Object.assign({}, row, { quickHostName: quickHostNameOf(host) }))
})
.catch(() => [])))
.then((groups) => groups.reduce((all, rows) => all.concat(rows), []))
.then((rows) => {
quickForwardsCache = { key, at: Date.now(), rows, pending: null }
return rows
})
.catch(() => {
quickForwardsCache = { key, at: Date.now(), rows: [], pending: null }
return []
})
quickForwardsCache = { key, at: Date.now(), rows: quickForwardsCache.rows, pending }
return pending
}
function quickWarn(error) {
try {
console.warn('[dsh-ssh-remote] quick connect action failed', error && error.message ? error.message : error)
} catch (warnError) {
}
}
function quickToast(key, vars) {
const text = typeof t === 'function' ? t(key, vars) : key
try {
if (typeof sshDialogToast === 'function') {
sshDialogToast(text)
return
}
} catch (error) {
}
try {
console.info(`[dsh-ssh-remote] ${text}`)
} catch (error) {
}
}
function quickOpenDevice(deviceId) {
if (typeof openPanel === 'function') {
openPanel({ deviceId })
return
}
quickWarn(new Error('openPanel is unavailable'))
}
function quickOpenProject(workspace) {
if (!workspace) return
const store = quickPanelStore()
if (store && typeof store.openFiles === 'function') {
try {
const result = store.openFiles(workspace)
if (result && typeof result.catch === 'function') result.catch(quickWarn)
closeQuickConnect()
return
} catch (error) {
quickWarn(error)
return
}
}
quickWarn(new Error('openFiles is unavailable'))
}
function quickCopyForward(row) {
const address = quickForwardAddress(row)
if (!address || typeof copyText !== 'function') {
quickWarn(new Error('forward address is unavailable'))
return
}
Promise.resolve(copyText(address))
.then((copied) => quickToast(copied ? 'quick.addressCopied' : 'quick.copyFailed', { address }))
.catch(() => quickToast('quick.copyFailed', { address }))
}
function quickOpenForward(row) {
const address = quickForwardAddress(row)
if (!address) return
try {
window.open(`http://${address}`, '_blank', 'noopener,noreferrer')
} catch (error) {
quickWarn(error)
}
}
function quickOpenCreate() {
if (typeof openCreateHostDialog === 'function') {
openCreateHostDialog()
return
}
if (typeof requestRemoteDialog === 'function') {
requestRemoteDialog(typeof openPanel === 'function' ? (options) => openPanel(options) : null)
return
}
if (typeof openPanel === 'function') {
openPanel()
return
}
quickWarn(new Error('create dialog opener is unavailable'))
}
let settingsSurfaceProvider = null
const quickSettingsTimers = new Set()
function quickSettingsDefer(callback, delay) {
const timer = setTimeout(() => {
quickSettingsTimers.delete(timer)
callback()
}, delay)
quickSettingsTimers.add(timer)
return timer
}
function disposeQuickSettingsTimers() {
for (const timer of quickSettingsTimers) clearTimeout(timer)
quickSettingsTimers.clear()
}
function registerSettingsSurfaceProvider(provider) {
settingsSurfaceProvider = typeof provider === 'function' ? provider : null
const registered = provider
return () => {
if (settingsSurfaceProvider === registered) settingsSurfaceProvider = null
}
}
function quickSettingsAvailable() {
if (typeof settingsSurfaceProvider === 'function') {
try {
if (settingsSurfaceProvider()) return true
} catch (error) {
quickWarn(error)
}
}
return false
}
function quickOpenSettings() {
if (typeof settingsSurfaceProvider === 'function') {
try {
const opener = settingsSurfaceProvider()
if (typeof opener === 'function') {
opener()
return
}
} catch (error) {
quickWarn(error)
}
}
quickWarn(new Error('settings surface is unavailable'))
}
async function quickReconnectAll() {
const hosts = quickSnapshotData(quickCurrentSnapshot()).hosts.filter((host) => host && host.id)
if (!hosts.length || typeof api !== 'function') return
const results = await Promise.all(hosts.map((host) => api('POST', '/ssh-remote/hosts/action', { id: host.id, op: 'reconnect' })
.then(() => ({ ok: true, host }))
.catch((error) => ({ ok: false, host, error }))))
const failed = results.filter((result) => !result.ok)
const store = quickPanelStore()
if (store && typeof store.refresh === 'function') {
try {
void Promise.resolve(store.refresh({ force: true })).catch(quickWarn)
} catch (error) {
quickWarn(error)
}
}
if (failed.length) {
quickToast('quick.reconnectFailed', { count: failed.length })
} else {
quickToast('quick.reconnectStarted', { count: results.length })
}
}
function quickRunCommand(id) {
switch (id) {
case 'create':
quickOpenCreate()
return
case 'import':
if (typeof openImportDialog === 'function') {
Promise.resolve(openImportDialog({ mode: 'add' })).catch(quickWarn)
return
}
quickWarn(new Error('openImportDialog is unavailable'))
return
case 'refresh': {
const store = quickPanelStore()
if (store && typeof store.refresh === 'function') {
void Promise.resolve(store.refresh({ force: true })).catch(quickWarn)
return
}
quickWarn(new Error('panelStore.refresh is unavailable'))
return
}
case 'reconnect':
void quickReconnectAll().catch(quickWarn)
return
case 'knownHosts':
if (typeof openKnownHostsDialog === 'function') {
Promise.resolve(openKnownHostsDialog()).catch(quickWarn)
return
}
quickWarn(new Error('openKnownHostsDialog is unavailable'))
return
case 'settings':
quickOpenSettings()
return
case 'panel':
if (typeof openPanel === 'function') {
openPanel()
return
}
quickWarn(new Error('openPanel is unavailable'))
return
default:
quickWarn(new Error(`unknown quick command: ${id}`))
}
}
function quickCommandAvailable(id, hostCount) {
switch (id) {
case 'create':
return typeof openCreateHostDialog === 'function'
|| typeof requestRemoteDialog === 'function'
|| typeof openPanel === 'function'
case 'import':
return typeof openImportDialog === 'function'
case 'refresh': {
const store = quickPanelStore()
return Boolean(store && typeof store.refresh === 'function')
}
case 'reconnect':
return hostCount > 0 && typeof api === 'function'
case 'knownHosts':
return typeof openKnownHostsDialog === 'function'
case 'settings':
return quickSettingsAvailable()
case 'panel':
return typeof openPanel === 'function'
default:
return false
}
}
function quickSignatureOf(values) {
return values
.map((value) => quickSignatureValue(value))
.join('\u0001')
}
function quickHostSignature(host) {
const item = host || {}
return quickSignatureOf([
item.id, item.name, item.host, item.username, item.port, item.kind, item.distro,
item.user, item.container, item.connState, item.connError, item.serviceState,
item.updating ? 1 : 0, item.disconnectedAt
])
}
function quickWorkspaceSignature(workspace) {
const item = workspace || {}
return quickSignatureOf([
item.id, item.name, item.remotePath, item.hostId, item.hostName,
item.nativeWorkspaceId, item.status, item.dshVersion
])
}
function quickDeviceItems(hosts, workspaces) {
const rows = []
for (const host of hosts) {
if (!host || !host.id) continue
const address = quickTargetLabel(host)
const presence = quickPresenceOf(host, workspaces)
rows.push({
id: `device:${host.id}`,
group: 'devices',
title: quickHostNameOf(host),
subtitle: address,
keywords: [
host.name, host.host, host.username, host.port, host.distro, host.user, host.container, address
].filter(Boolean).join(' '),
presence,
disabled: false,
canOpen: false,
run: () => quickOpenDevice(host.id)
})
}
return rows
}
function quickProjectItems(workspaces, hosts) {
const hostNames = new Map()
for (const host of hosts) {
if (host && host.id) hostNames.set(host.id, quickHostNameOf(host))
}
const rows = []
for (const workspace of workspaces) {
if (!workspace || !workspace.id) continue
const hostName = String(workspace.hostName || hostNames.get(workspace.hostId) || '')
const name = String(workspace.name || workspace.remotePath || workspace.id)
rows.push({
id: `project:${workspace.id}`,
group: 'projects',
title: hostName ? `${name} · ${hostName}` : name,
subtitle: String(workspace.remotePath || ''),
keywords: [workspace.name, workspace.remotePath, workspace.hostName, hostName, workspace.dshVersion].filter(Boolean).join(' '),
presence: null,
disabled: false,
canOpen: false,
run: () => quickOpenProject(workspace)
})
}
return rows
}
function quickForwardItems(forwardRows) {
const rows = []
for (const row of forwardRows) {
if (!row) continue
const hostName = String(row.quickHostName || '')
const address = quickForwardAddress(row)
rows.push({
id: `forward:${row.hostId || ''}:${row.id || `${row.localPort}-${row.remotePort}`}`,
group: 'forwards',
title: `${t('quick.copyAddress')} ${quickForwardTitle(row)}`,
subtitle: [hostName, address].filter(Boolean).join(' · '),
keywords: [
hostName,
row.direction === 'remote' ? '-R' : '-L',
row.localPort,
row.boundPort,
row.remotePort,
row.remoteHost,
address
].filter(Boolean).join(' '),
presence: null,
disabled: false,
canOpen: false,
run: () => quickCopyForward(row)
})
if (quickForwardCanOpen(row)) {
rows.push({
id: `forward-open:${row.hostId || ''}:${row.id || `${row.localPort}-${row.remotePort}`}`,
group: 'forwards',
title: `${t('quick.openAddress')} ${quickForwardTitle(row)}`,
subtitle: [hostName, address].filter(Boolean).join(' · '),
keywords: [hostName, address, row.localPort, row.remotePort].filter(Boolean).join(' '),
presence: null,
disabled: false,
canOpen: false,
run: () => quickOpenForward(row)
})
}
}
return rows
}
function quickCommandItems(ready, hostCount) {
const rows = []
for (const id of QUICK_COMMAND_ORDER) {
const available = quickCommandAvailable(id, hostCount)
rows.push({
id: `command:${id}`,
group: 'commands',
title: t(`quick.command.${id}`),
subtitle: '',
keywords: QUICK_COMMAND_KEYWORDS[id] || '',
presence: null,
disabled: !ready || !available,
canOpen: false,
run: () => quickRunCommand(id)
})
}
return rows
}
function QuickConnectOverlay() {
const [open, setOpen] = useState(quickPalette.snapshot.open)
useEffect(() => quickPalette.subscribe(() => setOpen(quickPalette.snapshot.open)), [])
if (!open) return null
return h(QuickConnectPanel)
}
function QuickConnectPanel() {
const panelRef = useRef(null)
const listRef = useRef(null)
const [snapshot, setSnapshot] = useState(quickCurrentSnapshot)
const [query, setQuery] = useState('')
const [activeId, setActiveId] = useState('')
const [forwardRows, setForwardRows] = useState(quickInitialForwardRows)
const [recentIds, setRecentIds] = useState(quickReadRecent)
const [retrying, setRetrying] = useState(false)
const dataRef = useRef({ hosts: [], workspaces: [] })
const data = quickSnapshotData(snapshot)
const hosts = data.hosts
const workspaces = data.workspaces
const ready = Boolean(snapshot && snapshot.data)
const failed = !ready && snapshot && snapshot.status === 'error'
const showRetry = failed || retrying
const hostKey = hosts.map(quickHostSignature).join('|')
const workspaceKey = workspaces.map(quickWorkspaceSignature).join('|')
const needsForwards = quickForwardsNeeded(query, hosts.length)
dataRef.current = { hosts, workspaces }
useEffect(() => {
const store = quickPanelStore()
if (!store || typeof store.subscribe !== 'function') return undefined
return store.subscribe(() => {
try {
setSnapshot(store.getSnapshot())
} catch (error) {
setSnapshot(null)
}
})
}, [])
useEffect(() => {
if (ready || failed || retrying) return
const store = quickPanelStore()
if (store && typeof store.refresh === 'function') {
try {
void Promise.resolve(store.refresh({ force: true })).catch(() => {})
} catch (error) {
}
}
}, [ready, failed, retrying])
useEffect(() => {
let cancelled = false
if (!needsForwards) return () => { cancelled = true }
quickLoadForwards(hosts)
.then((rows) => {
if (!cancelled) setForwardRows(rows)
})
.catch(() => {
if (!cancelled) setForwardRows([])
})
return () => { cancelled = true }
}, [needsForwards, hostKey])
useEffect(() => {
const input = panelRef.current && panelRef.current.querySelector('input')
if (!input) return
try {
input.focus({ preventScroll: true })
if (typeof input.select === 'function') input.select()
} catch (error) {
}
}, [])
useEffect(() => () => {
const target = quickPalette.snapshot.returnFocus
quickPalette.snapshot.returnFocus = null
if (!target || typeof target.focus !== 'function' || target.isConnected === false) return
window.setTimeout(() => {
try {
target.focus({ preventScroll: true })
} catch (error) {
}
}, 0)
}, [])
useEffect(() => {
sshModalScrollLock(true)
const onKeyDown = (event) => {
if (!event || event.key !== 'Tab') return
if (sshDialogStack.length > 0) return
const node = panelRef.current
if (!node || node.contains(document.activeElement)) return
event.preventDefault()
const input = node.querySelector('input')
if (input && typeof input.focus === 'function') {
try { input.focus({ preventScroll: true }) } catch (error) {   }
}
}
document.addEventListener('keydown', onKeyDown, true)
return () => {
document.removeEventListener('keydown', onKeyDown, true)
sshModalScrollLock(false)
}
}, [])
useEffect(() => {
const onKeyDown = (event) => {
if (!event || event.key !== 'Escape') return
if (sshDialogStack.length > 0) return
event.preventDefault()
event.stopPropagation()
closeQuickConnect()
}
window.addEventListener('keydown', onKeyDown, true)
return () => window.removeEventListener('keydown', onKeyDown, true)
}, [])
const inventory = useMemo(() => {
const current = dataRef.current
return quickDeviceItems(current.hosts, current.workspaces)
.concat(quickProjectItems(current.workspaces, current.hosts))
.concat(quickForwardItems(forwardRows))
.concat(quickCommandItems(ready || failed, current.hosts.length))
}, [hostKey, workspaceKey, forwardRows, ready, failed])
const groups = useMemo(() => {
const needle = String(query || '').trim()
if (!needle) {
const byId = new Map(inventory.map((item) => [item.id, item]))
const recent = recentIds.map((id) => byId.get(id)).filter(Boolean)
const commands = inventory.filter((item) => item.group === 'commands')
return [
{ id: 'recent', items: recent },
{ id: 'commands', items: commands }
].filter((group) => group.items.length > 0)
}
const matched = inventory.filter((item) => quickMatchesQuery(item, needle))
return QUICK_GROUP_ORDER
.filter((id) => id !== 'recent')
.map((id) => ({ id, items: matched.filter((item) => item.group === id) }))
.filter((group) => group.items.length > 0)
}, [inventory, query, recentIds])
const flatItems = useMemo(() => groups.reduce((all, group) => all.concat(group.items), []), [groups])
const flatKey = flatItems.map((item) => item.id).join('\u0000')
useEffect(() => {
if (!flatItems.length) {
if (activeId) setActiveId('')
return
}
const current = flatItems.find((item) => item.id === activeId && !item.disabled)
if (current) return
const first = flatItems.find((item) => !item.disabled) || flatItems[0]
setActiveId(first ? first.id : '')
}, [flatKey, ready, failed])
const activeIndex = flatItems.findIndex((item) => item.id === activeId)
const activeItem = activeIndex >= 0 ? flatItems[activeIndex] : null
useEffect(() => {
if (activeIndex < 0) return
const timer = window.setTimeout(() => {
try {
const node = document.getElementById(`sshR-quick-opt-${activeIndex}`)
if (node && typeof node.scrollIntoView === 'function') {
node.scrollIntoView({ block: 'nearest' })
}
} catch (error) {
}
}, 0)
return () => window.clearTimeout(timer)
}, [activeIndex, flatKey])
const execute = (item) => {
if (!item || item.disabled) return
const nextRecent = quickRemember(item.id)
setRecentIds(nextRecent)
closeQuickConnect()
window.setTimeout(() => {
try {
if (typeof item.run === 'function') item.run()
} catch (error) {
quickWarn(error)
}
}, 0)
}
const focusSearch = () => {
const input = panelRef.current && panelRef.current.querySelector('input')
if (input && typeof input.focus === 'function') {
try {
input.focus({ preventScroll: true })
} catch (error) {
}
}
}
const focusList = () => {
const node = listRef.current
if (node && typeof node.focus === 'function') {
try {
node.focus({ preventScroll: true })
} catch (error) {
}
}
}
const moveActive = (delta) => {
if (!flatItems.length) return
const enabled = flatItems.filter((item) => !item.disabled)
if (!enabled.length) return
const index = enabled.findIndex((item) => item.id === activeId)
const base = index < 0 ? (delta > 0 ? -1 : 0) : index
const next = enabled[(base + delta + enabled.length) % enabled.length]
if (next) setActiveId(next.id)
}
const retryLoad = () => {
if (retrying) return
const store = quickPanelStore()
if (!store || typeof store.refresh !== 'function') {
quickWarn(new Error('panelStore.refresh is unavailable'))
return
}
setRetrying(true)
try {
void Promise.resolve(store.refresh({ force: true }))
.catch(quickWarn)
.finally(() => setRetrying(false))
} catch (error) {
quickWarn(error)
setRetrying(false)
}
}
const onKeyDown = (event) => {
if (!event) return
if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
event.preventDefault()
moveActive(event.key === 'ArrowDown' ? 1 : -1)
return
}
if (event.key === 'Home' || event.key === 'End') {
const list = listRef.current
const panel = panelRef.current
if (event.target !== list && event.target !== panel) return
event.preventDefault()
const enabled = flatItems.filter((item) => !item.disabled)
if (!enabled.length) return
const next = event.key === 'Home' ? enabled[0] : enabled[enabled.length - 1]
if (next) setActiveId(next.id)
return
}
if (event.key === 'Tab') {
event.preventDefault()
const input = panelRef.current && panelRef.current.querySelector('input')
const inSearch = input && (event.target === input || document.activeElement === input)
if (inSearch) focusList()
else focusSearch()
return
}
if (event.key === 'Enter') {
event.preventDefault()
if (activeItem) execute(activeItem)
return
}
if (event.key === 'Escape') {
event.preventDefault()
event.stopPropagation()
closeQuickConnect()
}
}
const renderRow = (item, index) => {
const side = []
if (item.presence) {
side.push(h(StateDot, { key: 'dot', tone: item.presence.tone, size: 8 }))
if (item.presence.label) {
side.push(h('span', { key: 'label', className: 'sshR-quick-item-side-text' }, String(item.presence.label)))
}
}
return h('button', {
id: `sshR-quick-opt-${index}`,
key: item.id,
type: 'button',
role: 'option',
className: 'sshR-quick-item',
'aria-selected': item.id === activeId ? 'true' : 'false',
'aria-disabled': item.disabled ? 'true' : undefined,
'data-active': item.id === activeId ? 'true' : 'false',
'data-disabled': item.disabled ? 'true' : 'false',
tabIndex: -1,
title: item.disabled ? t('quick.unavailable') : (item.group === 'projects' ? t('quick.openFiles') : (item.subtitle || undefined)),
'aria-label': item.group === 'projects' ? `${item.title}, ${t('quick.openFiles')}` : undefined,
onMouseEnter: () => {
if (!item.disabled) setActiveId(item.id)
},
onClick: () => {
if (item.disabled) return
setActiveId(item.id)
execute(item)
}
},
h('span', { className: 'sshR-quick-item-main' },
h('span', { className: 'sshR-quick-item-title' }, String(item.title || '')),
item.subtitle ? h('span', { className: 'sshR-quick-item-sub' }, String(item.subtitle)) : null
),
side.length ? h('span', { className: 'sshR-quick-item-side' }, side) : null
)
}
let cursor = 0
const groupNodes = groups.map((group) => {
const rows = group.items.map((item) => renderRow(item, cursor++))
return h('div', {
key: group.id,
className: 'sshR-quick-group',
role: 'group',
'aria-label': t(`quick.group.${group.id}`)
},
h('div', { className: 'sshR-quick-group-head' }, t(`quick.group.${group.id}`)),
rows
)
})
const emptyNode = (ready || failed) && flatItems.length === 0
? h(EmptyState, {
icon: h(Icon, { name: 'search', size: 18 }),
title: String(query || '').trim() ? t('quick.noMatch') : t('quick.empty.title'),
hint: String(query || '').trim() ? t('quick.noMatchHint') : t('quick.empty.hint'),
action: String(query || '').trim()
? h(Btn, { kind: 'outline', size: 'sm', onClick: () => { setQuery(''); focusSearch() } }, t('quick.clearSearch'))
: null
})
: null
return h('div', {
className: 'sshR-quick-overlay',
onMouseDown: (event) => {
if (event && event.target === event.currentTarget) closeQuickConnect()
},
onKeyDown
},
h('div', {
ref: panelRef,
className: 'sshR-quick',
role: 'dialog',
'aria-modal': 'true',
'aria-label': t('quick.title')
},
h('div', { className: 'sshR-quick-head' },
h(Icon, { name: 'search', size: 14 }),
h('span', { className: 'sshR-quick-searchwrap' },
h(Input, {
className: 'sshR-quick-search',
value: query,
onChange: setQuery,
placeholder: t('quick.searchPlaceholder'),
'aria-label': t('quick.searchPlaceholder'),
autoFocus: true,
onKeyDown: undefined
})
)
),
!ready && !failed && !retrying ? h('div', { className: 'sshR-quick-loading', role: 'status' }, h(Spinner, { size: 12 }), h('span', null, t('quick.loading'))) : null,
showRetry ? h('div', { className: 'sshR-quick-loading' },
h('span', { role: 'status' }, retrying ? t('quick.retrying') : t('quick.loadFailed')),
h(Btn, {
kind: 'outline',
size: 'sm',
loading: retrying,
disabled: retrying,
onClick: retryLoad
}, t(retrying ? 'quick.retrying' : 'quick.retry'))
) : null,
h('div', {
ref: listRef,
className: 'sshR-quick-body',
role: 'listbox',
'aria-label': t('quick.listLabel'),
'aria-activedescendant': activeIndex >= 0 ? `sshR-quick-opt-${activeIndex}` : undefined,
'aria-busy': !ready && !failed ? 'true' : undefined,
tabIndex: -1
},
groupNodes,
emptyNode
),
h('div', { className: 'sshR-quick-foot' },
h('span', { className: 'sshR-quick-hint' }, t('quick.hint'))
)
)
)
}
function quickSignatureValue(value, stack) {
if (value === undefined || value === null) return ''
if (typeof value === 'string') return JSON.stringify(value)
if (typeof value !== 'object') return String(value)
const seen = Array.isArray(stack) ? stack : []
if (seen.includes(value)) return '[circular]'
seen.push(value)
let text
if (Array.isArray(value)) {
text = '[' + value.map((entry) => quickSignatureValue(entry, seen)).join(',') + ']'
} else {
const pairs = Object.keys(value).sort()
.map((key) => JSON.stringify(key) + ':' + quickSignatureValue(value[key], seen))
text = '{' + pairs.join(',') + '}'
}
seen.pop()
return text
}
function quickCachedForwards(hosts) {
const list = Array.isArray(hosts) ? hosts.filter((host) => host && host.id) : []
const key = quickForwardsHostKey(list)
if (!key) return []
const cache = quickForwardsCache
if (!cache || cache.pending || cache.key !== key) return []
if (!Array.isArray(cache.rows) || !cache.rows.length) return []
return quickForwardsCacheHit(cache, key, Date.now(), QUICK_FORWARDS_TTL_MS) ? cache.rows : []
}
function quickInitialForwardRows() {
return quickCachedForwards(quickSnapshotData(quickCurrentSnapshot()).hosts)
}
function installQuickConnectShortcut(ctx) {
try {
const shortcuts = ctx?.get?.('shortcuts')
if (!shortcuts || typeof shortcuts.register !== 'function') return () => {}
return shortcuts.register({
id: 'sshRemote.quickConnect',
label: () => t('quick.title'),
aliases: [],
defaults: {},
regions: ['page'],
modals: [],
resolve: (context) => {
if (!context || context.region !== 'page' || context.modal != null || quickIsEditableTarget(context.target)) return { status: 'pass' }
return { status: 'handled', run: openQuickConnect }
}
})
} catch (error) {
return () => {}
}
}
Object.assign(DICT.zh, {
'quick.title': '快速连接',
'quick.searchPlaceholder': '搜索设备、工作区、端口或命令…',
'quick.listLabel': '快速连接结果',
'quick.loading': '正在读取设备…',
'quick.loadFailed': '无法读取设备，请重试。',
'quick.retry': '重试',
'quick.retrying': '正在重试…',
'quick.openFiles': '打开远程文件',
'quick.noMatch': '没有匹配项',
'quick.noMatchHint': '换个关键字，或清空搜索。',
'quick.clearSearch': '清除搜索',
'quick.empty.title': '还没有可用的快捷项',
'quick.empty.hint': '先添加设备，或打开 SSH 远程面板。',
'quick.group.recent': '最近',
'quick.group.devices': '设备',
'quick.group.projects': '工作区',
'quick.group.forwards': '端口',
'quick.group.commands': '命令',
'quick.command.create': '新建连接',
'quick.command.import': '从 SSH config 导入',
'quick.command.refresh': '刷新设备',
'quick.command.reconnect': '全部重连',
'quick.command.knownHosts': '已知主机',
'quick.command.settings': '设置',
'quick.command.panel': '打开面板',
'quick.hint': '↑↓ 选择 · Enter 打开 · Esc 关闭',
'quick.unavailable': '暂时不可用',
'quick.copyAddress': '复制地址',
'quick.openAddress': '打开地址',
'quick.addressCopied': '已复制 {address}',
'quick.copyFailed': '复制地址失败：{address}',
'quick.reconnectStarted': '已开始重连 {count} 台设备',
'quick.reconnectFailed': '{count} 台设备重连失败'
})
Object.assign(DICT.en, {
'quick.title': 'Quick connect',
'quick.searchPlaceholder': 'Search devices, workspaces, ports or commands…',
'quick.listLabel': 'Quick connect results',
'quick.loading': 'Reading devices…',
'quick.loadFailed': 'Could not read devices. Please retry.',
'quick.retry': 'Retry',
'quick.retrying': 'Retrying…',
'quick.openFiles': 'Open remote files',
'quick.noMatch': 'No matches',
'quick.noMatchHint': 'Try another keyword, or clear the search.',
'quick.clearSearch': 'Clear search',
'quick.empty.title': 'Nothing quick to open yet',
'quick.empty.hint': 'Add a device first, or open the SSH Remote panel.',
'quick.group.recent': 'Recent',
'quick.group.devices': 'Devices',
'quick.group.projects': 'Workspaces',
'quick.group.forwards': 'Ports',
'quick.group.commands': 'Commands',
'quick.command.create': 'New connection',
'quick.command.import': 'Import from SSH config',
'quick.command.refresh': 'Refresh devices',
'quick.command.reconnect': 'Reconnect all',
'quick.command.knownHosts': 'Known hosts',
'quick.command.settings': 'Settings',
'quick.command.panel': 'Open panel',
'quick.hint': '↑↓ Select · Enter Open · Esc Close',
'quick.unavailable': 'Not available yet',
'quick.copyAddress': 'Copy address',
'quick.openAddress': 'Open address',
'quick.addressCopied': 'Copied {address}',
'quick.copyFailed': 'Could not copy {address}',
'quick.reconnectStarted': 'Reconnecting devices: {count}',
'quick.reconnectFailed': 'Devices that failed to reconnect: {count}'
})
exports.QuickConnectOverlay = QuickConnectOverlay
exports.openQuickConnect = openQuickConnect
exports.closeQuickConnect = closeQuickConnect
exports.installQuickConnectShortcut = installQuickConnectShortcut
exports.registerSettingsSurfaceProvider = registerSettingsSurfaceProvider
exports.disposeQuickSettingsTimers = disposeQuickSettingsTimers
function LocalBrowser({ value, onChange }) {
const hostPlatform = useBackendPlatform()
const [listing, setListing] = useState(null)
const [error, setError] = useState('')
const [loading, setLoading] = useState(false)
const [draft, setDraft] = useState(value || '')
const [query, setQuery] = useState('')
const [notice, setNotice] = useState('')
const [showHidden, setShowHidden] = useState(false)
const load = useCallback(async (path) => {
setLoading(true); setError(''); setQuery(''); setNotice('')
try {
const data = await api('GET', `/ssh-remote/local/list?path=${encodeURIComponent(path || '')}`)
setListing(data)
setDraft(data.path || '')
onChange(data.path || '')
} catch (err) {
setError(errorMessage(err))
} finally {
setLoading(false)
}
}, [])
useEffect(() => { void load(value || '') }, [])
const submit = (raw) => {
const intent = browserPathIntent(raw, listing, pathPlatformOf(hostPlatform))
if (intent.kind === 'search') {
setNotice('')
setQuery(intent.query)
return
}
if (!intent.target) { setNotice(intent.message); return }
void load(intent.target)
}
const needle = query.toLowerCase()
const entries = (listing?.entries || [])
.filter((entry) => entry.dir && (showHidden || !entry.hidden))
.filter((entry) => !needle || entry.name.toLowerCase().includes(needle))
const goLabel = browserPathIntent(draft, listing, pathPlatformOf(hostPlatform)).kind === 'search'
? t('z.browserFilterGo')
: t('z.browserGo')
return h('div', { className: 'rem-browser' },
h('div', { className: 'rem-browser-form' },
h('input', {
className: 'rem-input mono',
value: draft,
placeholder: t('z.folder.pathPlaceholder'),
'aria-label': t('z.folder.pathPlaceholder'),
spellCheck: false,
onChange: (event) => setDraft(event.target.value),
onKeyDown: (event) => {
if (event.key !== 'Enter') return
event.preventDefault()
submit(draft)
}
}),
h('div', { className: 'rem-browser-actions' },
h('button', {
type: 'button',
className: 'rem-btn rem-btn-secondary',
disabled: loading || !draft.trim(),
onClick: () => submit(draft)
}, goLabel),
h('button', {
type: 'button',
className: `rem-btn ${showHidden ? 'rem-btn-secondary' : 'rem-btn-ghost'}`,
'aria-pressed': showHidden ? 'true' : 'false',
onClick: () => setShowHidden((old) => !old)
}, showHidden ? t('z.browserHideHidden') : t('z.browserShowHidden'))
)
),
error ? h('div', { className: 'rem-browser-error' }, t('z.folder.errorUnavailable')) : null,
notice ? h('div', { className: 'rem-browser-error', role: 'alert' }, notice) : null,
h('div', { className: 'rem-browser-list' },
listing?.parent ? h('button', { type: 'button', className: 'rem-browser-row rem-browser-up', onClick: () => void load(listing.parent) },
h(Icon, { name: 'folder', size: 16 }),
h('span', null, t('z.browserParent'))
) : null,
loading ? h('div', { className: 'rem-browser-empty' }, t('z.browserLoading')) : null,
!loading && entries.length === 0
? h('div', { className: 'rem-browser-empty' }, query ? t('z.browserFilterEmpty', { query }) : t('z.browserNoSubdirs'))
: null,
entries.map((entry) => h('button', {
key: entry.path,
type: 'button',
className: 'rem-browser-row',
onClick: () => void load(entry.path)
},
h(Icon, { name: 'folder', size: 16 }),
h('span', null, entry.name)
))
)
)
}
let runtimeCtx = null
const rowMeta = { at: 0, workspaces: [], hosts: [], settings: null }
let rowMetaPromise = null
const rowMetaListeners = new Set()
const deviceSettingsFlow = {
pendingHostId: '',
seq: 0,
listeners: new Set(),
request(hostId) {
this.pendingHostId = String(hostId || '')
this.seq += 1
for (const listener of [...this.listeners]) {
try { listener(this.seq) } catch {   }
}
},
consume() {
const hostId = this.pendingHostId
this.pendingHostId = ''
return hostId
},
subscribe(listener) {
this.listeners.add(listener)
return () => this.listeners.delete(listener)
}
}
function openDeviceSettings(hostId) {
if (!hostId) return false
deviceSettingsFlow.request(hostId)
try {
runtimeCtx?.get?.('layout')?.selectPanel('ssh-remote')
} catch {
}
return true
}
function applyRowMeta(data) {
if (!data || typeof data !== 'object') return rowMeta
rowMeta.workspaces = Array.isArray(data.workspaces) ? data.workspaces : []
rowMeta.hosts = Array.isArray(data.hosts) ? data.hosts : []
rowMeta.settings = data.settings || null
rowMeta.at = Date.now()
notifyRowMeta()
return rowMeta
}
async function loadRowMeta(force = false) {
if (!force && Date.now() - rowMeta.at < 6000) return rowMeta
if (rowMetaPromise) return rowMetaPromise
rowMetaPromise = api('GET', '/ssh-remote/overview')
.then((data) => applyRowMeta(data))
.catch(() => rowMeta)
.finally(() => { rowMetaPromise = null })
return rowMetaPromise
}
function subscribeRowMeta(listener) {
rowMetaListeners.add(listener)
return () => rowMetaListeners.delete(listener)
}
function notifyRowMeta() {
for (const listener of [...rowMetaListeners]) {
try {
listener(rowMeta)
} catch {
}
}
}
const rowDialogFlow = {
snapshot: { open: false, mode: 'rename', workspace: null },
listeners: new Set(),
set(patch) {
this.snapshot = { ...this.snapshot, ...patch }
for (const listener of [...this.listeners]) {
try { listener() } catch {   }
}
},
subscribe(listener) {
this.listeners.add(listener)
return () => this.listeners.delete(listener)
},
request(workspace, mode) {
this.set({ open: true, mode: mode === 'remove' ? 'remove' : 'rename', workspace })
},
close() {
this.set({ open: false, mode: 'rename', workspace: null })
}
}
function workspaceStatusView(workspace, host) {
if (host?.serviceState === 'stopped') {
return { icon: 'offline', label: t('device.status.stopped'), online: false }
}
if (host?.disconnectedAt) {
return { icon: 'offline', label: t('device.status.disconnected'), online: false }
}
const state = workspace?.status?.state
if (state === 'running') return { icon: 'online', label: '', online: true }
if (state === 'starting') return { icon: 'starting', label: t('row.connecting'), online: false }
if (state === 'error') return { icon: 'error', label: t('row.failed'), online: false }
if (host?.connState === 'connecting') {
return { icon: 'starting', label: t('device.status.connecting'), online: false }
}
return { icon: 'offline', label: t('row.offline'), online: false }
}
function rowActionIconSvg(kind, size, useSprite) {
const icon = typeof rowActionIcon === 'function' ? rowActionIcon(kind) : null
const NS = 'http://www.w3.org/2000/svg'
const svg = document.createElementNS(NS, 'svg')
svg.setAttribute('width', String(size))
svg.setAttribute('height', String(size))
svg.setAttribute('aria-hidden', 'true')
if (icon) svg.setAttribute('data-icon', icon.symbol)
if (useSprite && icon && typeof document.getElementById === 'function' && document.getElementById(icon.symbol)) {
const use = document.createElementNS(NS, 'use')
use.setAttribute('href', `#${icon.symbol}`)
svg.appendChild(use)
return svg
}
svg.setAttribute('viewBox', '0 0 16 16')
svg.setAttribute('fill', 'none')
svg.setAttribute('stroke', 'currentColor')
svg.setAttribute('stroke-width', '1')
svg.setAttribute('stroke-linecap', 'round')
svg.setAttribute('stroke-linejoin', 'round')
for (const d of icon ? icon.paths : []) {
const node = document.createElementNS(NS, 'path')
node.setAttribute('d', d)
svg.appendChild(node)
}
return svg
}
function rowActionIconNode(kind, size) {
const icon = typeof rowActionIcon === 'function' ? rowActionIcon(kind) : null
if (!icon) return null
if (typeof document.getElementById !== 'function' || !document.getElementById(icon.symbol)) return null
return rowActionIconSvg(kind, size, true)
}
function rowActionFallbackIcon(kind, size = 14) {
return rowActionIconSvg(kind, size, false)
}
function rowActionButton(kind, label) {
const button = document.createElement('button')
button.type = 'button'
button.className = 'dsh-ssh-row-btn'
button.title = label
button.setAttribute('aria-label', label)
button.appendChild(rowActionIconNode(kind, 14) || rowActionFallbackIcon(kind, 14))
return button
}
function startNativeSession(nativeWorkspaceId) {
try {
const workspace = runtimeCtx?.get?.('uiWorkspace')
if (!workspace) return false
if (typeof workspace.startSession === 'function') {
workspace.startSession(String(nativeWorkspaceId))
return true
}
if (typeof workspace.openWorkspace === 'function') {
workspace.openWorkspace(String(nativeWorkspaceId))
return true
}
} catch {
}
return false
}
Object.assign(DICT.zh, {
'transfers.title': '传输队列',
'transfers.count': '{count} 个任务',
'transfers.refresh': '刷新',
'transfers.empty': '还没有传输任务',
'transfers.emptyHint': '上传本机文件到远端，或把远端文件下载到本机，进度会显示在这里。',
'transfers.upload': '上传文件',
'transfers.loadFailed': '传输队列加载失败',
'transfers.noHost': '没有选中的设备，无法查看传输队列',
'transfers.cancel': '取消',
'transfers.cancelling': '取消中…',
'transfers.retry': '重试',
'transfers.retrying': '重试中…',
'transfers.retryFailed': '重试失败，任务可能已过期；刷新列表后再试。',
'transfers.retryBusy': '队列已满或任务还在跑，稍后再试。',
'transfers.eta': '剩余 {eta}',
'transfers.progressText': '{name}：已传 {percent}%（{done} / {total}）',
'transfers.live': '传输队列：{running} 个进行中，{failed} 个失败',
'transfers.failedFallback': '传输失败',
'transfers.taskFiles': '{done}/{total} 个文件',
'transfers.taskUnnamed': '传输任务',
'transfers.state.queued': '排队中',
'transfers.state.running': '传输中',
'transfers.state.done': '已完成',
'transfers.state.failed': '失败',
'transfers.state.cancelled': '已取消',
'transfers.state.unknown': '未知状态',
'transfers.upload.title': '上传文件',
'transfers.upload.to': '目标目录：{dir}',
'transfers.upload.noTarget': '没有远端目录，先回到文件列表再试。',
'transfers.upload.localDir': '本机目录',
'transfers.upload.files': '本机文件',
'transfers.upload.loading': '正在列出文件…',
'transfers.upload.loadFailed': '列不出这个目录的文件',
'transfers.upload.empty': '这个目录没有文件',
'transfers.upload.emptyHint': '换一个本机目录试试。',
'transfers.upload.selectAll': '全选',
'transfers.upload.clearAll': '清空',
'transfers.upload.selected': '已选 {count} 个文件',
'transfers.upload.conflict': '同名文件',
'transfers.upload.conflict.rename': '重命名',
'transfers.upload.conflict.overwrite': '覆盖',
'transfers.upload.conflict.skip': '跳过',
'transfers.upload.submit': '上传 {count} 个文件',
'transfers.upload.submitting': '正在加入队列…',
'transfers.upload.queued': '已加入传输队列',
'transfers.upload.failedHint': '检查文件名和目标目录后再试；已选文件不会丢。'
})
Object.assign(DICT.en, {
'transfers.title': 'Transfers',
'transfers.count': '{count} tasks',
'transfers.refresh': 'Refresh',
'transfers.empty': 'No transfers yet',
'transfers.emptyHint': 'Upload local files to the remote or download remote files; progress appears here.',
'transfers.upload': 'Upload files',
'transfers.loadFailed': 'Could not load the transfer queue',
'transfers.noHost': 'No device selected, so the transfer queue cannot be shown',
'transfers.cancel': 'Cancel',
'transfers.cancelling': 'Cancelling…',
'transfers.retry': 'Retry',
'transfers.retrying': 'Retrying…',
'transfers.retryFailed': 'Retry failed; the task may have expired. Refresh the list and try again.',
'transfers.retryBusy': 'The queue is full or the task is still running; try again shortly.',
'transfers.eta': '{eta} left',
'transfers.progressText': '{name}: {percent}% ({done} / {total})',
'transfers.live': 'Transfers: {running} in progress, {failed} failed',
'transfers.failedFallback': 'Transfer failed',
'transfers.taskFiles': '{done}/{total} files',
'transfers.taskUnnamed': 'Transfer',
'transfers.state.queued': 'Queued',
'transfers.state.running': 'Transferring',
'transfers.state.done': 'Done',
'transfers.state.failed': 'Failed',
'transfers.state.cancelled': 'Cancelled',
'transfers.state.unknown': 'Unknown',
'transfers.upload.title': 'Upload files',
'transfers.upload.to': 'Target folder: {dir}',
'transfers.upload.noTarget': 'No remote folder yet; reopen the files list.',
'transfers.upload.localDir': 'Local folder',
'transfers.upload.files': 'Files here',
'transfers.upload.loading': 'Listing files…',
'transfers.upload.loadFailed': 'Could not list files in this folder',
'transfers.upload.empty': 'No files in this folder',
'transfers.upload.emptyHint': 'Pick another local folder.',
'transfers.upload.selectAll': 'Select all',
'transfers.upload.clearAll': 'Clear',
'transfers.upload.selected': '{count} selected',
'transfers.upload.conflict': 'Same-name file',
'transfers.upload.conflict.rename': 'Rename',
'transfers.upload.conflict.overwrite': 'Overwrite',
'transfers.upload.conflict.skip': 'Skip',
'transfers.upload.submit': 'Upload {count} files',
'transfers.upload.submitting': 'Adding to the queue…',
'transfers.upload.queued': 'Added to the transfer queue',
'transfers.upload.failedHint': 'Check the file names and the target folder, then retry; your selection is kept.'
})
const TRANSFER_POLL_MS = 900
const TRANSFER_IDLE_POLL_MS = 5000
const transferRefreshListeners = new Set()
function transferRefreshQueue() {
for (const listener of [...transferRefreshListeners]) {
try {
listener()
} catch {
}
}
}
function transferUiIsEnglish() {
if (typeof isEnglishUi === 'function') {
try {
return isEnglishUi() === true
} catch {
}
}
try {
return typeof document !== 'undefined' &&
String((document.documentElement && document.documentElement.lang) || '').toLowerCase().startsWith('en')
} catch {
return false
}
}
const TRANSFER_CJK_TEXT = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u
const TRANSFER_ERROR_EN = {
'transfer-busy': 'Another transfer is still running.',
'transfer-cancelled': 'The transfer was cancelled.',
'transfer-connection-lost': 'The SSH connection was lost during the transfer.',
'transfer-local-disk-full': 'Not enough space on this machine.',
'transfer-not-found': 'That transfer task no longer exists or has expired.',
'transfer-permission-denied': 'Permission denied on the transfer path.',
'transfer-remote-disk-full': 'Not enough space on the remote device.',
'transfer-source-missing': 'The source file is missing or unreadable.',
'transfer-target-changed': 'The source or target file changed during the transfer.',
'transfer-verify-failed': 'The transferred file did not match the expected size.'
}
function transferErrorText(error) {
const item = error || {}
const message = String(item.message || '')
if (!transferUiIsEnglish()) return message || t('transfers.failedFallback')
const code = String(item.code || '')
const mapped = code ? TRANSFER_ERROR_EN[code] : ''
if (mapped) return mapped
if (message && !TRANSFER_CJK_TEXT.test(message)) return message
return t('transfers.failedFallback')
}
function transferStateKey(state) {
const known = {
queued: 'transfers.state.queued',
running: 'transfers.state.running',
done: 'transfers.state.done',
failed: 'transfers.state.failed',
cancelled: 'transfers.state.cancelled'
}
return known[String(state || '')] || 'transfers.state.unknown'
}
function transferPercent(progress) {
const item = progress || {}
const total = Number(item.totalBytes)
if (!Number.isFinite(total) || total <= 0) return null
const done = Number(item.transferredBytes)
const value = Number.isFinite(done) && done > 0 ? done : 0
const percent = Math.floor((value / total) * 100)
if (percent <= 0) return 0
if (percent >= 100) return 100
return percent
}
function transferBytesText(bytes) {
const value = Number(bytes)
if (!Number.isFinite(value) || value < 0) return ''
if (value < 1024) return `${Math.round(value)} B`
const units = ['KiB', 'MiB', 'GiB']
let size = value / 1024
let index = 0
while (size >= 1024 && index < units.length - 1) {
size /= 1024
index += 1
}
const digits = size >= 100 ? 0 : 1
return `${size.toFixed(digits)} ${units[index]}`
}
function transferRateText(bytesPerSec) {
const value = Number(bytesPerSec)
if (!Number.isFinite(value) || value <= 0) return ''
return `${transferBytesText(value)}/s`
}
function transferEtaText(etaSec) {
const value = Number(etaSec)
if (!Number.isFinite(value) || value <= 0) return ''
if (value < 1) return '<1s'
const total = Math.round(value)
const hours = Math.floor(total / 3600)
const minutes = Math.floor((total % 3600) / 60)
const seconds = total % 60
if (hours > 0) return `${hours}h ${minutes}m`
if (minutes > 0) return `${minutes}m ${seconds}s`
return `${seconds}s`
}
function transferBaseName(path) {
const text = String(path || '').replace(/[\\/]+$/u, '')
if (!text) return ''
const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
return cut >= 0 ? text.slice(cut + 1) : text
}
function transferTaskName(task) {
const item = task || {}
const progress = item.progress || {}
const files = item.files || {}
let total = Number(files.total)
if (!Number.isFinite(total)) total = Number(progress.filesTotal)
let done = Number(files.done)
if (!Number.isFinite(done)) done = Number(progress.filesDone)
if (!Number.isFinite(done) || done < 0) done = 0
if (Number.isFinite(total) && total > 1) {
return t('transfers.taskFiles', { done: done, total: total })
}
const current = transferBaseName(progress.currentFile)
if (current) return current
return t('transfers.taskUnnamed')
}
function transferStateTone(state) {
const key = String(state || '')
if (key === 'running') return 'progress'
if (key === 'done') return 'success'
if (key === 'failed') return 'error'
return 'neutral'
}
function transferErrorHint(error) {
if (!error) return ''
const english = transferUiIsEnglish()
const hint = english ? (error.hintEn || error.hint) : (error.hint || error.hintEn)
return String(hint || '')
}
function transferHasActiveTasks(tasks) {
for (const task of Array.isArray(tasks) ? tasks : []) {
const state = String((task && task.state) || '')
if (state === 'queued' || state === 'running') return true
}
return false
}
function transferPollDue(input) {
const source = input || {}
if (source.active === true) return true
const now = Number(source.now)
const last = Number(source.lastPollAt)
if (!Number.isFinite(now) || !Number.isFinite(last)) return true
return now - last >= TRANSFER_IDLE_POLL_MS
}
function transferTaskSignature(task) {
const item = task || {}
const files = item.files || {}
const progress = item.progress || {}
const error = item.error || {}
return JSON.stringify([
String(item.id || ''),
String(item.state || ''),
String(item.op || ''),
Number(item.attempts) || 0,
files.total ?? null,
files.done ?? null,
progress.totalBytes ?? null,
progress.transferredBytes ?? null,
progress.bytesPerSec ?? null,
progress.etaSec ?? null,
progress.filesDone ?? null,
progress.filesTotal ?? null,
String(progress.currentFile || ''),
String(error.code || ''),
String(error.message || ''),
String(error.hint || ''),
String(error.hintEn || ''),
error.retryable === true
])
}
function transferMergeTasks(previous, incoming) {
const rows = Array.isArray(incoming) ? incoming : []
const before = Array.isArray(previous) ? previous : []
const byId = new Map()
for (const row of before) {
const id = String((row && row.id) || '')
if (id) byId.set(id, row)
}
let changed = before !== previous || before.length !== rows.length
const next = new Array(rows.length)
for (let index = 0; index < rows.length; index += 1) {
const task = rows[index]
const id = String((task && task.id) || '')
const old = id ? byId.get(id) : undefined
const kept = old && transferTaskSignature(old) === transferTaskSignature(task) ? old : task
next[index] = kept
if (!changed && kept !== before[index]) changed = true
}
return changed ? next : previous
}
function transferLiveSummary(tasks) {
const counts = { running: 0, failed: 0 }
for (const task of Array.isArray(tasks) ? tasks : []) {
const state = String((task && task.state) || '')
if (state === 'queued' || state === 'running') counts.running += 1
else if (state === 'failed') counts.failed += 1
}
return counts
}
function transferLiveText(tasks) {
const counts = transferLiveSummary(tasks)
if (counts.running === 0 && counts.failed === 0) return ''
return t('transfers.live', counts)
}
function transferProgressLabel(task) {
const progress = (task && task.progress) || {}
const percent = transferPercent(progress)
if (percent === null) return ''
const transferred = Number(progress.transferredBytes)
const total = Number(progress.totalBytes)
return t('transfers.progressText', {
name: transferTaskName(task),
percent,
done: transferBytesText(Number.isFinite(transferred) && transferred > 0 ? transferred : 0),
total: transferBytesText(total)
})
}
function TransferRow(props) {
const task = props.task || {}
const state = String(task.state || '')
const progress = task.progress || {}
const percent = transferPercent(progress)
const name = transferTaskName(task)
const progressLabel = transferProgressLabel(task)
const busy = props.busy === true
const failed = state === 'failed'
const error = task.error || {}
const cancelable = (state === 'queued' || state === 'running') && typeof props.onCancel === 'function'
const retryable = (state === 'failed' || state === 'cancelled') && typeof props.onRetry === 'function' && props.retried !== true
const [retrying, setRetrying] = useState(false)
const doRetry = async () => {
if (retrying) return
setRetrying(true)
try {
await props.onRetry(task)
} finally {
setRetrying(false)
}
}
const meta = []
const transferred = Number(progress.transferredBytes)
const total = Number(progress.totalBytes)
if (Number.isFinite(total) && total > 0) {
meta.push(`${transferBytesText(transferred)} / ${transferBytesText(total)}`)
} else if (Number.isFinite(transferred) && transferred > 0) {
meta.push(transferBytesText(transferred))
}
const rate = transferRateText(progress.bytesPerSec)
if (rate && state === 'running') meta.push(rate)
const eta = transferEtaText(progress.etaSec)
if (eta && state === 'running') meta.push(t('transfers.eta', { eta: eta }))
return h('div', { className: 'sshR-transfer-row', 'data-state': state },
h('span', { className: 'sshR-transfer-op', 'aria-hidden': 'true' },
h(Icon, { name: task.op === 'download' ? 'chevronDown' : 'chevronUp', size: 14 })
),
h('div', { className: 'sshR-transfer-main' },
h('div', { className: 'sshR-transfer-head' },
h('span', { className: 'sshR-transfer-name sshR-truncate', title: name }, name),
h(Tag, { tone: transferStateTone(state) }, t(transferStateKey(state)))
),
h('div', {
className: 'sshR-transfer-bar',
role: 'progressbar',
'aria-label': name,
'aria-valuemin': 0,
'aria-valuemax': 100,
'aria-valuenow': percent === null ? undefined : percent,
'aria-valuetext': progressLabel || undefined,
'data-state': state,
'data-indeterminate': percent === null ? 'true' : 'false'
},
h('div', {
className: 'sshR-transfer-bar-fill',
style: percent === null ? undefined : { '--sshR-progress': percent + '%' }
})
),
meta.length > 0 ? h('div', { className: 'sshR-transfer-meta' },
meta.map((text, index) => h('span', { key: index, className: 'sshR-transfer-meta-item' }, text))
) : null,
failed ? h(ErrorRow, {
className: 'sshR-transfer-error',
message: transferErrorText(error),
detail: transferErrorHint(error) || undefined,
code: String(error.code || '') || undefined
}) : null
),
cancelable ? h(Btn, {
kind: 'outline',
size: 'sm',
className: 'sshR-transfer-cancel',
disabled: busy,
loading: busy,
onClick: () => props.onCancel(task)
}, busy ? t('transfers.cancelling') : t('transfers.cancel')) : null,
retryable ? h('button', {
type: 'button',
className: 'sshR-transfer-retry',
'data-testid': 'transfer-retry',
disabled: retrying,
'aria-busy': retrying ? 'true' : undefined,
title: t('transfers.retry'),
onClick: () => { void doRetry() }
}, retrying ? t('transfers.retrying') : t('transfers.retry')) : null
)
}
const TRANSFER_ROW_MEMO = typeof React.memo === 'function' ? React.memo : function (component) { return component }
const TransferRowMemo = TRANSFER_ROW_MEMO(TransferRow)
function TransferQueue(props) {
const hostId = String((props && props.hostId) || '')
const onOpenFiles = props && typeof props.onOpenFiles === 'function' ? props.onOpenFiles : null
const [tasks, setTasks] = useState([])
const [loading, setLoading] = useState(Boolean(hostId))
const [loadError, setLoadError] = useState('')
const [cancelBusy, setCancelBusy] = useState({})
const [retryError, setRetryError] = useState(null)
const [retriedFrom, setRetriedFrom] = useState(() => new Set())
const mountedRef = useRef(true)
const seqRef = useRef(0)
const timerRef = useRef(null)
const refreshRef = useRef(null)
const cancelBusyRef = useRef(null)
if (cancelBusyRef.current === null) cancelBusyRef.current = new Set()
const tasksRef = useRef([])
const activeRef = useRef(false)
const lastPollAtRef = useRef(0)
const applyTasks = useCallback((next) => {
tasksRef.current = next
activeRef.current = transferHasActiveTasks(next)
setTasks(next)
}, [])
const refresh = useCallback(async (options) => {
const silent = Boolean(options && options.silent)
if (!hostId) return
const seq = seqRef.current + 1
seqRef.current = seq
lastPollAtRef.current = Date.now()
if (!silent) setLoading(true)
try {
const data = await api('GET', `/ssh-remote/transfer/list?hostId=${encodeURIComponent(hostId)}`)
if (!mountedRef.current || seq !== seqRef.current) return
const list = Array.isArray(data && data.tasks) ? data.tasks : []
applyTasks(transferMergeTasks(tasksRef.current, list))
setLoadError('')
if (!silent) {
setRetryError(null)
setRetriedFrom((prev) => {
if (prev.size === 0) return prev
const live = new Set(list.map((row) => String((row && row.id) || '')))
const next = new Set()
for (const oldId of prev) if (live.has(oldId)) next.add(oldId)
return next.size === prev.size ? prev : next
})
}
} catch (failure) {
if (!mountedRef.current || seq !== seqRef.current) return
if (!silent) setLoadError(errorMessage(failure))
} finally {
if (mountedRef.current && seq === seqRef.current && !silent) setLoading(false)
}
}, [hostId, applyTasks])
refreshRef.current = refresh
useEffect(() => {
mountedRef.current = true
applyTasks([])
lastPollAtRef.current = 0
setLoadError('')
setCancelBusy({})
setRetryError(null)
setRetriedFrom(new Set())
if (cancelBusyRef.current) cancelBusyRef.current.clear()
seqRef.current += 1
if (!hostId) {
setLoading(false)
return undefined
}
void refresh()
return () => {
mountedRef.current = false
}
}, [hostId, refresh, applyTasks])
useEffect(() => {
if (!hostId) return undefined
const tick = () => {
if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
if (!transferPollDue({ active: activeRef.current, now: Date.now(), lastPollAt: lastPollAtRef.current })) return
if (refreshRef.current) void refreshRef.current({ silent: true }).catch((error) => pollFailure(error, 'transfers'))
}
timerRef.current = setInterval(tick, TRANSFER_POLL_MS)
const onVisibility = () => {
if (typeof document !== 'undefined' && document.visibilityState === 'visible' && refreshRef.current) {
void refreshRef.current({ silent: true }).catch((error) => pollFailure(error, 'transfers'))
}
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
return () => {
if (timerRef.current) {
clearInterval(timerRef.current)
timerRef.current = null
}
if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
}
}, [hostId])
useEffect(() => {
const listener = () => {
if (!mountedRef.current || !refreshRef.current) return
void refreshRef.current({ silent: true }).catch(() => {})
}
transferRefreshListeners.add(listener)
return () => {
transferRefreshListeners.delete(listener)
}
}, [])
const cancelTask = useCallback(async (task) => {
const id = String((task && task.id) || '')
if (!id) return
if (cancelBusyRef.current && cancelBusyRef.current.has(id)) return
if (cancelBusyRef.current) cancelBusyRef.current.add(id)
setCancelBusy((current) => ({ ...current, [id]: true }))
try {
const data = await api('POST', '/ssh-remote/transfer/cancel', { id })
if (!mountedRef.current) return
const snapshot = data && data.task
if (snapshot && snapshot.id) {
applyTasks(tasksRef.current.map((row) => (String(row.id) === String(snapshot.id) ? snapshot : row)))
} else {
void refresh({ silent: true })
}
} catch (failure) {
if (!mountedRef.current) return
setLoadError(errorMessage(failure))
void refresh({ silent: true })
} finally {
if (cancelBusyRef.current) cancelBusyRef.current.delete(id)
if (mountedRef.current) {
setCancelBusy((current) => {
const next = { ...current }
delete next[id]
return next
})
}
}
}, [refresh, applyTasks])
const retryTask = useCallback(async (task) => {
const id = String((task && task.id) || '')
if (!id) return
setRetryError(null)
try {
const data = await api('POST', '/ssh-remote/transfer/retry', { id })
if (!mountedRef.current) return
const snapshot = data && data.task
if (snapshot && snapshot.id) {
if (String(snapshot.id) !== id) {
setRetriedFrom((prev) => {
const next = new Set(prev)
next.add(id)
return next
})
}
const rows = Array.isArray(tasksRef.current) ? tasksRef.current : []
const at = rows.findIndex((row) => String(row.id) === String(snapshot.id))
if (at < 0) {
applyTasks([snapshot, ...rows])
} else {
const next = rows.slice()
next[at] = snapshot
applyTasks(next)
}
} else {
void refresh({ silent: true })
}
} catch (failure) {
if (!mountedRef.current) return
const busy = String((failure && failure.code) || '') === 'transfer-busy'
setRetryError({
message: t(busy ? 'transfers.retryBusy' : 'transfers.retryFailed'),
detail: String((failure && failure.hint) || '') || errorMessage(failure)
})
void refresh({ silent: true })
}
}, [refresh, applyTasks])
const head = h('div', { className: 'sshR-transfers-head' },
h('h3', { className: 'sshR-transfers-title' }, t('transfers.title')),
h('span', { className: 'sshR-transfers-count' }, t('transfers.count', { count: tasks.length })),
h('div', { className: 'sshR-transfers-actions' },
h(Btn, {
kind: 'ghost',
size: 'icon',
title: t('transfers.refresh'),
'aria-label': t('transfers.refresh'),
disabled: loading,
icon: h(Icon, { name: 'rotate', size: 14 }),
onClick: () => void refresh()
})
)
)
let body
if (!hostId) {
body = h(EmptyState, { title: t('transfers.noHost') })
} else if (loading && tasks.length === 0 && !loadError) {
body = h('div', { className: 'sshR-transfers-loading' },
h(Spinner, { size: 14 }),
h('span', { className: 'sshR-caption' }, t('common.loading'))
)
} else if (tasks.length === 0 && loadError) {
body = h(ErrorRow, {
message: t('transfers.loadFailed'),
detail: loadError,
onRetry: () => void refresh()
})
} else if (tasks.length === 0) {
body = h('div', { className: 'sshR-transfers-body' },
retryError ? h(ErrorRow, {
className: 'sshR-transfers-error',
message: retryError.message,
detail: retryError.detail || undefined
}) : null,
h(EmptyState, {
icon: h(Icon, { name: 'box', size: 20 }),
title: t('transfers.empty'),
hint: t('transfers.emptyHint'),
action: onOpenFiles
? h(Btn, { kind: 'primary', size: 'sm', onClick: () => onOpenFiles() }, t('transfers.upload'))
: undefined
})
)
} else {
body = h('div', { className: 'sshR-transfers-body' },
loadError ? h(ErrorRow, {
className: 'sshR-transfers-error',
message: t('transfers.loadFailed'),
detail: loadError,
onRetry: () => void refresh()
}) : null,
retryError ? h(ErrorRow, {
className: 'sshR-transfers-error',
message: retryError.message,
detail: retryError.detail || undefined
}) : null,
h('div', { className: 'sshR-transfers-list' },
tasks.map((task, index) => h(TransferRowMemo, {
key: String(task.id || `row-${index}`),
task: task,
busy: Boolean(cancelBusy[String(task.id || '')]),
retried: retriedFrom.has(String(task.id || '')),
onCancel: cancelTask,
onRetry: retryTask
}))
)
)
}
return h('div', { className: 'sshR-transfers', 'data-testid': 'transfer-queue' },
h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' }, transferLiveText(tasks)),
head,
body
)
}
const TRANSFER_CONFLICT_VALUES = ['rename', 'overwrite', 'skip']
function transferConflictOptions() {
return [
{ value: 'rename', label: t('transfers.upload.conflict.rename') },
{ value: 'overwrite', label: t('transfers.upload.conflict.overwrite') },
{ value: 'skip', label: t('transfers.upload.conflict.skip') }
]
}
function TransferUploadPanel(props) {
const hostId = String((props && props.hostId) || '')
const remoteDir = String((props && props.remoteDir) || '')
const onClose = props && typeof props.onClose === 'function' ? props.onClose : null
const [localDir, setLocalDir] = useState('')
const [listing, setListing] = useState('idle')
const [files, setFiles] = useState([])
const [listError, setListError] = useState('')
const [chosen, setChosen] = useState([])
const [conflict, setConflict] = useState('rename')
const [busy, setBusy] = useState(false)
const [failure, setFailure] = useState(null)
const aliveRef = useRef(true)
const listSeqRef = useRef(0)
useEffect(() => () => { aliveRef.current = false }, [])
const listFiles = useCallback(async (dir) => {
const target = String(dir || '')
const seq = listSeqRef.current + 1
listSeqRef.current = seq
if (!target) {
setListing('idle')
setFiles([])
setChosen([])
return
}
setListing('loading')
setListError('')
setFiles([])
setChosen([])
try {
const data = await api('GET', `/ssh-remote/local/list-files?path=${encodeURIComponent(target)}`)
if (!aliveRef.current || seq !== listSeqRef.current) return
setFiles(Array.isArray(data && data.entries) ? data.entries : [])
setListing('ready')
} catch (error) {
if (!aliveRef.current || seq !== listSeqRef.current) return
setListError(errorMessage(error))
setListing('failed')
}
}, [])
useEffect(() => { void listFiles(localDir) }, [localDir, listFiles])
const chosenSet = new Set(chosen)
const allChosen = files.length > 0 && files.every((entry) => chosenSet.has(String(entry.path)))
const toggleFile = (path, on) => {
const key = String(path || '')
if (!key) return
setChosen((current) => {
const next = new Set(current)
if (on) next.add(key)
else next.delete(key)
return [...next]
})
}
const toggleAll = () => {
setChosen(allChosen ? [] : files.map((entry) => String(entry.path)))
}
const submit = async () => {
if (busy) return
const localPaths = files
.filter((entry) => chosenSet.has(String(entry.path)))
.map((entry) => String(entry.path))
if (localPaths.length === 0 || !hostId || !remoteDir) return
setBusy(true)
setFailure(null)
try {
await api('POST', '/ssh-remote/transfer/enqueue', {
hostId,
op: 'upload',
localPaths,
remoteDir,
conflict
})
if (!aliveRef.current) return
if (typeof showFilesNotice === 'function') showFilesNotice(t('transfers.upload.queued'))
transferRefreshQueue()
if (onClose) onClose()
else setBusy(false)
} catch (error) {
if (!aliveRef.current) return
const hint = String((error && error.hint) || '') || t('transfers.upload.failedHint')
setFailure({ message: errorMessage(error), hint })
setBusy(false)
}
}
const head = h('div', { className: 'sshR-upload-head' },
h('div', { className: 'sshR-upload-head-main' },
h('h4', { className: 'sshR-upload-title' }, t('transfers.upload.title')),
remoteDir
? h('p', { className: 'sshR-upload-target', title: remoteDir }, t('transfers.upload.to', { dir: remoteDir }))
: h('p', { className: 'sshR-upload-target' }, t('transfers.upload.noTarget'))
),
h('div', { className: 'sshR-upload-head-actions' },
h(Btn, {
kind: 'ghost',
size: 'icon',
title: t('common.close'),
'aria-label': t('common.close'),
icon: h(Icon, { name: 'x', size: 14 }),
disabled: busy,
onClick: () => { if (onClose && !busy) onClose() }
})
)
)
const filesBar = h('div', { className: 'sshR-upload-bar' },
h('span', { className: 'sshR-upload-label' }, t('transfers.upload.files')),
h('span', { className: 'sshR-upload-count' }, t('transfers.upload.selected', { count: chosen.length })),
h(Btn, {
kind: 'ghost',
size: 'sm',
disabled: busy || listing !== 'ready' || files.length === 0,
onClick: toggleAll
}, allChosen ? t('transfers.upload.clearAll') : t('transfers.upload.selectAll'))
)
let fileBody
if (listing === 'loading') {
fileBody = h('div', { className: 'sshR-upload-state' },
h(Spinner, { size: 14 }),
h('span', { className: 'sshR-caption' }, t('transfers.upload.loading'))
)
} else if (listing === 'failed') {
fileBody = h(ErrorRow, {
className: 'sshR-upload-error',
message: t('transfers.upload.loadFailed'),
detail: listError,
onRetry: () => void listFiles(localDir)
})
} else if (files.length === 0) {
fileBody = h(EmptyState, {
icon: h(Icon, { name: 'box', size: 20 }),
title: t('transfers.upload.empty'),
hint: t('transfers.upload.emptyHint')
})
} else {
fileBody = h('div', { className: 'sshR-upload-list' },
files.map((entry) => h('div', {
key: String(entry.path),
className: 'sshR-upload-row',
title: String(entry.path)
},
h(Check, {
checked: chosenSet.has(String(entry.path)),
disabled: busy,
label: String(entry.name || entry.path || ''),
onChange: (on) => toggleFile(entry.path, on)
}),
h('span', { className: 'sshR-upload-size' }, transferBytesText(entry.size))
))
)
}
const foot = h('div', { className: 'sshR-upload-foot' },
h('div', { className: 'sshR-upload-conflict' },
h('span', { className: 'sshR-upload-label' }, t('transfers.upload.conflict')),
h(SegmentedControl, {
value: conflict,
label: t('transfers.upload.conflict'),
disabled: busy,
options: transferConflictOptions(),
onChange: (next) => {
const value = String(next || '')
setConflict(TRANSFER_CONFLICT_VALUES.includes(value) ? value : 'rename')
}
})
),
h('div', { className: 'sshR-upload-actions' },
h(Btn, {
kind: 'outline',
disabled: busy,
onClick: () => { if (onClose && !busy) onClose() }
}, t('common.cancel')),
h(Btn, {
kind: 'primary',
loading: busy,
disabled: busy || chosen.length === 0 || !hostId || !remoteDir,
onClick: () => void submit()
}, busy ? t('transfers.upload.submitting') : t('transfers.upload.submit', { count: chosen.length }))
)
)
return h('div', {
className: 'sshR-upload-panel',
'data-testid': 'transfer-upload-panel',
onKeyDown: (event) => {
if (event.key !== 'Escape' || busy || !onClose) return
event.stopPropagation()
onClose()
}
},
head,
h('div', { className: 'sshR-upload-browse' },
h('span', { className: 'sshR-upload-label' }, t('transfers.upload.localDir')),
h(LocalBrowser, { value: localDir, onChange: setLocalDir })
),
h('div', { className: 'sshR-upload-files' }, filesBar, fileBody),
failure ? h(ErrorRow, {
className: 'sshR-upload-error',
message: transferErrorText(failure),
detail: failure.hint || undefined
}) : null,
foot
)
}
const REMOTE_FILES_KIND = 'ssh-remote-files'
const REMOTE_FILES_ID = 'dsh-ssh-remote-files'
const REMOTE_FILE_KIND = 'ssh-remote-file'
const REMOTE_FILE_ID = 'dsh-ssh-remote-file'
const REMOTE_FILE_LIMIT = 256 * 1024
const REMOTE_EDIT_MAX_BYTES = 10 * 1024 * 1024
const REMOTE_EDIT_POLL_MS = 2000
const REMOTE_TREE_PAGE_SIZE = 500
let remoteFilesTabReady = false
Object.assign(DICT.zh, {
'files.reload': '重新加载',
'files.download': '下载',
'files.emptyFile': '空文件',
'files.showMore': '显示更多（还有 {count} 项）',
'files.directory': '这是一个目录，不能预览',
'files.unavailable': '远程文件暂不可用，请稍后再试',
'editor.open': '用本机编辑器打开',
'editor.openShort': '本机编辑',
'editor.editing': '编辑中',
'editor.save': '保存到远端',
'editor.overwriteRemote': '覆盖远端',
'editor.discardLocal': '放弃本地',
'editor.retry': '重试',
'editor.stop': '停止编辑',
'editor.stopConfirmTitle': '停止编辑？',
'editor.stopConfirmBody': '本地还有没处理完的改动（保存失败或远端冲突）。停止后本机临时文件会被清理，这些改动会丢失。',
'editor.stopConfirmKeep': '继续编辑',
'editor.stopConfirmStop': '停止并丢弃',
'editor.localEditorFallback': '本机编辑器',
'editor.sshOnly': '只有 SSH 设备支持用本机编辑器打开',
'editor.tipTooLarge': '文件超过 10 MB，只能下载',
'editor.tipBinary': '二进制文件只能下载',
'editor.state.clean': '已同步',
'editor.state.saved': '已保存',
'editor.state.conflict': '远端已变化，未覆盖',
'editor.state.error': '同步失败：{message}',
'editor.state.unknown': '保存结果未知',
'editor.state.notExecuted': '保存未执行，远端没有改动',
'editor.unknownDetail': '远端可能已经写入，但没能确认。先在远端核对文件，再决定是否覆盖。',
'editor.recheck': '重新核对',
'editor.unavailable': '本机编辑器不可用',
'editor.conflictNote': '覆盖会丢掉远端的新改动；放弃本地会重新拉取远端内容。',
'editor.localLabel': '本地',
'editor.remoteLabel': '远端',
'editor.openDir': '打开目录',
'editor.openSettings': '设置本机编辑器',
'editor.settingsTitle': '本机编辑器',
'editor.settingsSubtitle': '本机临时文件一改就同步回远端；远端变了会停下来让你选。',
'editor.settingsLabel': '可执行文件路径',
'editor.settingsPlaceholder': 'code 或 C:\\Program Files\\...\\cursor.exe',
'editor.settingsHint': '填可执行文件路径，例如 code 或 C:\\Program Files\\...\\cursor.exe；留空自动检测。',
'editor.notice.opened': '已用 {name} 打开，改动会自动同步到远端',
'editor.notice.closed': '已停止同步，本地临时文件已清理',
'editor.notice.stopped': '已停止编辑',
'editor.notice.discarded': '已放弃本地修改，重新拉取远端文件',
'editor.diffToggle': '查看远端改动',
'editor.diffHide': '收起改动',
'editor.diffHint': '对比的是「你打开时」和「远端现在」：绿色是远端新增的行，红色是远端删掉的行。',
'editor.diffLines': '你打开时 {before} 行 · 远端现在 {after} 行',
'editor.diffLoading': '正在读取远端改动…',
'editor.diffFailed': '读取远端改动失败，稍后再试一次',
'editor.diffEmpty': '远端和你打开时一模一样，没有行级差异',
'editor.diffTruncated': '改动较多，只显示前 {count} 处',
'editor.diffTooLarge': '文件太大，无法展示行级差异',
'editor.diffBinary': '二进制文件，无法展示行级差异',
'editor.diffUnavailable': '暂时拿不到差异'
})
Object.assign(DICT.en, {
'files.reload': 'Reload',
'files.download': 'Download',
'files.emptyFile': 'Empty file',
'files.showMore': 'Show more ({count} remaining)',
'files.directory': 'This is a directory; it cannot be previewed',
'files.unavailable': 'Remote files are unavailable right now; try again in a moment.',
'editor.open': 'Open in local editor',
'editor.openShort': 'Local',
'editor.editing': 'Editing',
'editor.save': 'Save to remote',
'editor.overwriteRemote': 'Overwrite remote',
'editor.discardLocal': 'Discard local',
'editor.retry': 'Retry',
'editor.stop': 'Stop editing',
'editor.stopConfirmTitle': 'Stop editing?',
'editor.stopConfirmBody': 'Local changes are still unresolved (a failed save or a remote conflict). Stopping deletes the local temp copy, so those changes are lost.',
'editor.stopConfirmKeep': 'Keep editing',
'editor.stopConfirmStop': 'Stop and discard',
'editor.localEditorFallback': 'Local editor',
'editor.sshOnly': 'Only SSH devices support the local editor',
'editor.tipTooLarge': 'File is over 10 MB; download only',
'editor.tipBinary': 'Binary files can only be downloaded',
'editor.state.clean': 'Synced',
'editor.state.saved': 'Saved',
'editor.state.conflict': 'Remote changed; not overwritten',
'editor.state.error': 'Sync failed: {message}',
'editor.state.unknown': 'Save result unknown',
'editor.state.notExecuted': 'Save did not run; the remote is unchanged',
'editor.unknownDetail': 'The remote file may already have been written, but the result could not be confirmed. Check the remote file before overwriting.',
'editor.recheck': 'Check again',
'editor.unavailable': 'Local editor unavailable',
'editor.conflictNote': 'Overwriting discards the remote changes; discarding local reloads the remote file.',
'editor.localLabel': 'Local',
'editor.remoteLabel': 'Remote',
'editor.openDir': 'Open folder',
'editor.openSettings': 'Set local editor',
'editor.settingsTitle': 'Local editor',
'editor.settingsSubtitle': 'The local temp copy syncs back whenever it changes; if the remote changes first, syncing stops and asks you.',
'editor.settingsLabel': 'Executable path',
'editor.settingsPlaceholder': 'code or C:\\Program Files\\...\\cursor.exe',
'editor.settingsHint': 'Enter the executable path, such as code or C:\\Program Files\\...\\cursor.exe; leave empty to auto-detect.',
'editor.notice.opened': 'Opened in {name}; changes sync back automatically',
'editor.notice.closed': 'Stopped syncing; local temp files cleaned up',
'editor.notice.stopped': 'Stopped editing',
'editor.notice.discarded': 'Local changes discarded; the remote file was downloaded again',
'editor.diffToggle': 'View remote changes',
'editor.diffHide': 'Hide changes',
'editor.diffHint': 'This compares the version you opened with the remote now: green lines were added on the remote, red lines were removed on the remote.',
'editor.diffLines': '{before} lines when you opened · {after} lines on the remote now',
'editor.diffLoading': 'Loading the remote changes…',
'editor.diffFailed': 'Could not load the remote changes; try again in a moment',
'editor.diffEmpty': 'The remote is identical to the version you opened; no line-level changes',
'editor.diffTruncated': 'Many changes; only the first {count} are shown',
'editor.diffTooLarge': 'File too large to show a line-level diff',
'editor.diffBinary': 'Binary file; no line-level diff',
'editor.diffUnavailable': 'The diff is unavailable right now'
})
const REMOTE_FILES_PREFIX = 'dsh-resource://ssh-files/'
const REMOTE_FILE_PREFIX = 'dsh-resource://ssh-file/'
function remoteFilesAddress(hostId, path) {
return `${REMOTE_FILES_PREFIX}${encodeURIComponent(hostId)}/${encodeURIComponent(path)}`
}
function remoteFileAddress(hostId, path) {
return `${REMOTE_FILE_PREFIX}${encodeURIComponent(hostId)}/${encodeURIComponent(path)}`
}
function parseRemoteAddress(address, prefix) {
const text = String(address || '')
if (!text.startsWith(prefix)) return null
const rest = text.slice(prefix.length)
const cut = rest.indexOf('/')
if (cut < 0) return null
try {
const hostId = decodeURIComponent(rest.slice(0, cut))
const path = decodeURIComponent(rest.slice(cut + 1))
return hostId && path ? { hostId, path } : null
} catch {
return null
}
}
function tabAddress(props) {
try {
const info = props?.useTabInfo?.()
return String(info?.tab?.contentId || info?.tab?.navigation?.address || '')
} catch {
return ''
}
}
function remotePathBase(path) {
const parts = String(path || '').split('/').filter(Boolean)
return parts.pop() || String(path || '')
}
function remoteParentDir(path) {
const parts = String(path || '').split('/')
parts.pop()
return parts.join('/') || '/'
}
function openRemoteDirectory(hostId, filePath) {
if (!hostId) return
const dir = remoteParentDir(filePath)
try {
const right = runtimeCtx?.get?.('sidebarRight')
if (!right) return
if (typeof right.openResource === 'function') {
right.openResource(remoteFilesAddress(hostId, dir), { kind: REMOTE_FILES_KIND })
} else {
right.openTab?.(REMOTE_FILES_KIND, { params: { hostId, path: dir } })
}
} catch {
}
}
const activeFileEdits = new Map()
let filesCloseHandlerReady = false
const FILE_EDIT_NOTICE_MS = 4000
function fileClock(iso) {
const time = Date.parse(String(iso || ''))
if (!Number.isFinite(time)) return ''
const date = new Date(time)
const pad = (part) => String(part).padStart(2, '0')
return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
function shortSha(value) {
const text = String(value || '')
return text ? text.slice(0, 8) : '—'
}
function filesUiIsEnglish() {
if (typeof isEnglishUi === 'function') {
try {
return isEnglishUi() === true
} catch {
}
}
try {
return typeof document !== 'undefined' &&
String((document.documentElement && document.documentElement.lang) || '').toLowerCase().startsWith('en')
} catch {
return false
}
}
function localizedHint(source) {
return filesUiIsEnglish()
? String(source?.hintEn || source?.hint || '')
: String(source?.hint || source?.hintEn || '')
}
function fileFailureText(failure) {
const code = String(failure?.code || '')
if (code === 'editor-unavailable') return t('editor.unavailable')
if (code === 'file-binary') return t('files.binary')
if (code === 'file-too-large') return t('editor.tipTooLarge')
return failure?.message || t('common.unknownError')
}
function previewToolbarStat(data) {
const source = data || {}
const hasSize = source.size !== null && source.size !== undefined && source.size !== ''
const rawSize = hasSize ? Number(source.size) : NaN
let size = Number.isFinite(rawSize) ? rawSize : null
if (size === null && source.truncated !== true) {
const hasBytes = source.bytes !== null && source.bytes !== undefined && source.bytes !== ''
const readBytes = hasBytes ? Number(source.bytes) : NaN
if (Number.isFinite(readBytes) && readBytes >= 0) size = readBytes
}
const mtime = typeof source.mtime === 'string' && source.mtime ? source.mtime : ''
return { size, mtime }
}
function editorStopNeedsConfirm(status) {
const state = String((status && status.state) || '')
return state === 'conflict' || state === 'error'
}
const filesTimers = new Set()
let filesTimerDisposerReady = false
function scheduleFilesTimer(run, ms) {
const id = window.setTimeout(() => {
filesTimers.delete(id)
try {
run()
} catch {
}
}, ms)
filesTimers.add(id)
return id
}
function clearFilesTimers() {
for (const id of filesTimers) {
try {
window.clearTimeout(id)
} catch {
}
}
filesTimers.clear()
}
function ensureFilesTimerDisposer() {
if (filesTimerDisposerReady || typeof window === 'undefined') return
filesTimerDisposerReady = true
try {
window.addEventListener('pagehide', clearFilesTimers, { once: true })
} catch {
}
}
function showFilesNotice(text) {
const message = String(text || '').trim()
if (!message || typeof document === 'undefined') return
ensureFilesTimerDisposer()
try {
const node = document.createElement('div')
node.className = 'sshR-files-notice'
node.setAttribute('role', 'status')
node.textContent = message
document.body.appendChild(node)
scheduleFilesTimer(() => {
try {
node.remove()
} catch {
node.parentNode?.removeChild(node)
}
}, FILE_EDIT_NOTICE_MS)
} catch {
}
}
function base64Bytes(text) {
const binary = window.atob(String(text || ''))
const bytes = new Uint8Array(binary.length)
for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
return bytes
}
function saveBlobDownload(name, blob) {
try {
const url = URL.createObjectURL(blob)
const link = document.createElement('a')
link.href = url
link.download = String(name || 'download')
link.style.display = 'none'
document.body.appendChild(link)
link.click()
link.remove()
ensureFilesTimerDisposer()
scheduleFilesTimer(() => URL.revokeObjectURL(url), 1500)
return true
} catch {
return false
}
}
async function downloadRemoteFile(hostId, remotePath, fallbackName) {
const query = `/ssh-remote/files/download?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(remotePath)}`
let controller = null
let timer = null
if (typeof AbortController === 'function') {
controller = new AbortController()
timer = window.setTimeout(() => { try { controller.abort() } catch {   } }, 120000)
}
try {
const response = await fetch(apiPath(query), controller ? { signal: controller.signal } : undefined)
const contentType = String(response.headers.get('content-type') || '')
if (contentType.includes('application/json')) {
const data = await response.json().catch(() => ({}))
if (!response.ok || data.ok === false || typeof data.data !== 'string') {
const failure = new Error(data.error || data.message || `HTTP ${response.status}`)
failure.code = data.code || ''
failure.hint = localizedHint(data)
throw failure
}
const saved = saveBlobDownload(data.name || fallbackName, new Blob([base64Bytes(data.data)], { type: 'application/octet-stream' }))
if (!saved) throw new Error(t('common.unknownError'))
return Number(data.size) || 0
}
if (!response.ok) throw new Error(`HTTP ${response.status}`)
const blob = await response.blob()
if (!saveBlobDownload(fallbackName, blob)) throw new Error(t('common.unknownError'))
return blob.size
} catch (error) {
if (error?.name === 'AbortError') throw new Error(t('api.timeout'))
throw error
} finally {
if (timer) window.clearTimeout(timer)
}
}
function ensureFilesCloseHandler() {
if (filesCloseHandlerReady) return
let right = null
try {
right = runtimeCtx?.get?.('sidebarRight')
} catch {
right = null
}
if (!right || typeof right.registerCloseHandler !== 'function') return
try {
right.registerCloseHandler(REMOTE_FILE_KIND, (_sessionId, tab) => {
const address = String(tab?.contentId || '')
const editId = address ? activeFileEdits.get(address) : ''
if (!editId) return
activeFileEdits.delete(address)
void api('POST', '/ssh-remote/files/stop-edit', { editId }).catch(() => {})
showFilesNotice(t('editor.notice.closed'))
})
filesCloseHandlerReady = true
} catch {
}
}
function RemoteFilesTitle() {
return t('files.title')
}
function RemoteFileTitle(props) {
const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILE_PREFIX)
const base = coords ? coords.path.split('/').filter(Boolean).pop() : ''
return base || t('files.previewTitle')
}
function remoteEntryName(entry) {
const item = entry || {}
const relative = String(item.relPath || item.name || '')
if (relative) return relative
const absolute = String(item.path || '')
if (!absolute) return ''
return absolute.split(/[\\/]+/u).filter(Boolean).pop() || ''
}
function remoteJoinPath(dir, name) {
const base = String(dir == null ? '' : dir)
const tail = String(name == null ? '' : name)
if (!tail) return base
if (/^[/\\]/u.test(tail) || /^[A-Za-z]:[\\/]/u.test(tail)) return tail
if (!base) return tail
const trimmed = base === '/' ? '/' : base.replace(/[\\/]+$/u, '')
const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/'
return trimmed.endsWith(sep) ? trimmed + tail : trimmed + sep + tail
}
function remoteEntryPath(dir, entry) {
return remoteJoinPath(dir, remoteEntryName(entry))
}
function remoteListEntries(data, dirPath) {
const source = Array.isArray(data && data.entries) ? data.entries : []
return source
.map((entry) => ({ name: remoteEntryName(entry), dir: entry && entry.dir === true }))
.filter((entry) => Boolean(entry.name))
}
function remoteTreeRows(root, levels, expanded, limits) {
const source = levels || {}
const open = expanded instanceof Set ? expanded : new Set(Array.isArray(expanded) ? expanded : [])
const pages = limits || {}
const rows = []
const pageOf = (path) => {
const value = Number(pages[path])
if (!Number.isFinite(value) || value < REMOTE_TREE_PAGE_SIZE) return REMOTE_TREE_PAGE_SIZE
return Math.floor(value)
}
const walk = (path, depth) => {
const level = source[path]
if (!level || level.status === 'loading') {
rows.push({ kind: 'loading', path, depth })
return
}
if (level.status === 'failed') {
rows.push({ kind: 'failed', path, depth, error: String(level.error || '') })
return
}
const entries = Array.isArray(level.entries) ? level.entries : []
if (entries.length === 0) {
rows.push({ kind: 'empty', path, depth })
return
}
const shown = entries.slice(0, pageOf(path))
for (const entry of shown) {
const entryPath = remoteEntryPath(path, entry)
const isOpen = entry.dir === true && open.has(entryPath)
rows.push({ kind: 'entry', entry, path: entryPath, depth, expanded: isOpen })
if (isOpen) walk(entryPath, depth + 1)
}
if (entries.length > shown.length) {
rows.push({ kind: 'more', path, depth, remaining: entries.length - shown.length })
}
}
walk(String(root || ''), 0)
return rows
}
function remoteTreeTabStop(key, focusPath, firstActionable) {
const target = String(focusPath || firstActionable || '')
return target && String(key) === target ? 0 : -1
}
function remoteTreeFocusIndex(key, current, count) {
const size = Number(count)
if (!Number.isFinite(size) || size <= 0) return -1
const at = Number.isFinite(Number(current)) ? Math.max(0, Math.floor(Number(current))) : -1
if (key === 'Home') return 0
if (key === 'End') return size - 1
if (key === 'ArrowDown') return at < 0 ? 0 : Math.min(size - 1, at + 1)
if (key === 'ArrowUp') return at < 0 ? 0 : Math.max(0, at - 1)
return -1
}
function RemoteFileRow(props) {
const row = props.row || {}
const entry = row.entry || {}
const rowPath = String(row.path || '')
const depth = Number(row.depth) || 0
const active = props.active === true
const tabStop = props.tabStop === true ? 0 : -1
const style = { paddingLeft: `${8 + depth * 18}px` }
const name = h('span', { className: 'dsh-ssh-files-name' }, entry.name)
const icon = h('span', { className: 'dsh-ssh-files-icon' }, h(Icon, { name: entry.dir ? 'folder' : 'file', size: 16 }))
if (entry.dir) {
return h('button', {
type: 'button',
className: 'dsh-ssh-files-row',
style,
title: rowPath,
role: 'treeitem',
'aria-level': depth + 1,
'aria-expanded': row.expanded ? 'true' : 'false',
tabIndex: tabStop,
onFocus: () => props.onFocus(rowPath),
onClick: () => props.onToggle(rowPath)
},
h('span', { className: 'dsh-ssh-files-caret' }, h(Icon, { name: 'chevronRight', size: 16 })),
icon,
name
)
}
return h('button', {
type: 'button',
className: 'dsh-ssh-files-row',
style,
title: rowPath,
role: 'treeitem',
'aria-level': depth + 1,
'aria-current': active ? 'true' : undefined,
tabIndex: tabStop,
onFocus: () => props.onFocus(rowPath),
onClick: () => props.onOpen(rowPath)
},
h('span', { className: 'dsh-ssh-files-caret' }),
icon,
name
)
}
const REMOTE_FILE_ROW_MEMO = typeof React.memo === 'function' ? React.memo : function (component) { return component }
const RemoteFileRowMemo = REMOTE_FILE_ROW_MEMO(RemoteFileRow)
function remoteTreeRowExtra(row, options) {
const source = row || {}
const depth = Number(source.depth) || 0
const level = depth + 1
if (source.kind === 'loading') {
return h('p', {
key: `loading:${source.path}`,
className: 'dsh-ssh-files-note',
role: 'treeitem',
'aria-level': level,
'aria-disabled': 'true'
}, t('files.loading'))
}
if (source.kind === 'failed') {
return h('div', {
key: `failed:${source.path}`,
className: 'dsh-ssh-files-failed',
role: 'treeitem',
'aria-level': level,
'aria-disabled': 'true'
},
h('p', { className: 'dsh-ssh-files-note' }, `${t('files.failed')}: ${source.error || ''}`),
h('button', { type: 'button', className: 'dsh-ssh-files-retry', onClick: () => options.onRetry(source.path) }, t('files.retry'))
)
}
if (source.kind === 'empty') {
return h('p', {
key: `empty:${source.path}`,
className: 'dsh-ssh-files-note',
role: 'treeitem',
'aria-level': level,
'aria-disabled': 'true'
}, t('files.empty'))
}
const moreKey = `more:${source.path}`
return h('button', {
type: 'button',
key: moreKey,
className: 'dsh-ssh-files-retry',
style: { marginLeft: `${8 + depth * 18}px` },
role: 'treeitem',
'aria-level': level,
tabIndex: remoteTreeTabStop(moreKey, options.focusPath, options.firstActionable),
onFocus: () => options.onFocus(moreKey),
onClick: () => options.onShowMore(source.path)
}, t('files.showMore', { count: source.remaining }))
}
function RemoteFilesBody(props) {
const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILES_PREFIX)
const hostId = coords?.hostId || ''
const root = coords?.path || ''
const [levels, setLevels] = useState({})
const [expanded, setExpanded] = useState(() => new Set(root ? [root] : []))
const [uploadOpen, setUploadOpen] = useState(false)
const [treeLimits, setTreeLimits] = useState({})
const [focusPath, setFocusPath] = useState('')
const [activePath, setActivePath] = useState('')
const pending = useRef(new Set())
const requested = useRef(new Set())
const load = useCallback(async (path) => {
if (!hostId || !path || pending.current.has(path)) return
pending.current.add(path)
requested.current.add(path)
setLevels((prev) => ({
...prev,
[path]: prev[path]?.entries ? { ...prev[path], status: 'ready' } : { status: 'loading' }
}))
try {
const data = await api('GET', `/ssh-remote/remote/list?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}`)
setLevels((prev) => ({ ...prev, [path]: { status: 'ready', entries: remoteListEntries(data, path) } }))
} catch (error) {
setLevels((prev) => ({ ...prev, [path]: { status: 'failed', error: error.message } }))
} finally {
pending.current.delete(path)
}
}, [hostId])
useEffect(() => {
if (root) void load(root)
}, [root, load])
const toggle = useCallback((path) => {
setExpanded((prev) => {
const next = new Set(prev)
if (next.has(path)) next.delete(path)
else next.add(path)
return next
})
if (!requested.current.has(path)) void load(path)
}, [load])
const openFile = useCallback((path) => {
if (!hostId) return
setActivePath(path)
try {
const right = runtimeCtx?.get?.('sidebarRight')
if (right && typeof right.openResource === 'function') {
right.openResource(remoteFileAddress(hostId, path), { kind: REMOTE_FILE_KIND })
} else {
right?.openTab?.(REMOTE_FILE_KIND, { params: { hostId, path } })
}
} catch (error) {
console.warn('[dsh-ssh-remote] file preview failed', error)
}
}, [hostId])
const focusRow = useCallback((key) => {
setFocusPath(String(key || ''))
}, [])
const showMore = useCallback((path) => {
setTreeLimits((prev) => ({
...prev,
[path]: (Number(prev[path]) || REMOTE_TREE_PAGE_SIZE) + REMOTE_TREE_PAGE_SIZE
}))
}, [])
const retryLevel = useCallback((path) => {
setLevels((prev) => {
const next = { ...prev }
delete next[path]
return next
})
void load(path)
}, [load])
const treeRows = useMemo(
() => (hostId && root ? remoteTreeRows(root, levels, expanded, treeLimits) : []),
[hostId, root, levels, expanded, treeLimits]
)
const treeModel = useMemo(() => {
let first = ''
const actionable = new Set()
for (const row of treeRows) {
if (row.kind === 'entry') {
actionable.add(row.path)
if (!first) first = row.path
} else if (row.kind === 'more') {
const moreKey = `more:${row.path}`
actionable.add(moreKey)
if (!first) first = moreKey
}
}
return { first, actionable }
}, [treeRows])
const tabTarget = focusPath && treeModel.actionable.has(focusPath) ? focusPath : treeModel.first
const rows = useMemo(() => treeRows.map((row) => {
if (row.kind === 'entry') {
return h(RemoteFileRowMemo, {
key: row.path,
row,
active: !row.entry.dir && row.path === activePath,
tabStop: remoteTreeTabStop(row.path, tabTarget, treeModel.first) === 0,
onFocus: focusRow,
onToggle: toggle,
onOpen: openFile
})
}
return remoteTreeRowExtra(row, {
focusPath: tabTarget,
firstActionable: treeModel.first,
onFocus: focusRow,
onRetry: retryLevel,
onShowMore: showMore
})
}), [treeRows, activePath, tabTarget, treeModel, focusRow, toggle, openFile, retryLevel, showMore])
const rootLevel = root ? levels[root] : null
const treeBusy = Boolean(root) && (!rootLevel || rootLevel.status === 'loading')
if (!hostId || !root) {
return h('div', { className: 'dsh-ssh-files' },
h('div', { className: 'dsh-ssh-files-tree' },
h('p', { className: 'dsh-ssh-files-note', role: 'alert' }, t('files.failed'))
)
)
}
const onTreeKeyDown = (event) => {
const key = String((event && event.key) || '')
const tree = event.currentTarget
if (!tree || typeof tree.querySelectorAll !== 'function') return
const items = []
for (const node of tree.querySelectorAll('[role="treeitem"]')) {
if (node.getAttribute('aria-disabled') !== 'true') items.push(node)
}
if (items.length === 0) return
const target = event.target && typeof event.target.closest === 'function'
? event.target.closest('[role="treeitem"]')
: null
const current = items.indexOf(target)
if (key === 'ArrowRight' || key === 'ArrowLeft') {
const node = current >= 0 ? items[current] : null
const expanded = node ? node.getAttribute('aria-expanded') : null
if (node && key === 'ArrowRight' && expanded === 'false') {
event.preventDefault()
node.click()
return
}
if (node && key === 'ArrowRight' && expanded === 'true') {
const level = Number(node.getAttribute('aria-level')) || 1
const child = items[current + 1]
if (child && (Number(child.getAttribute('aria-level')) || 1) > level) {
event.preventDefault()
if (typeof child.focus === 'function') child.focus()
return
}
}
if (node && key === 'ArrowLeft' && expanded === 'true') {
event.preventDefault()
node.click()
return
}
if (node && key === 'ArrowLeft') {
const level = Number(node.getAttribute('aria-level')) || 1
for (let index = current - 1; index >= 0; index -= 1) {
if ((Number(items[index].getAttribute('aria-level')) || 1) < level) {
event.preventDefault()
items[index].focus()
return
}
}
return
}
}
const next = remoteTreeFocusIndex(key, current, items.length)
if (next < 0) return
event.preventDefault()
const node = items[next]
if (node && typeof node.focus === 'function') node.focus()
}
const actions = h('div', { className: 'sshR-files-actions' },
h('button', {
type: 'button',
className: 'sshR-files-upload-btn',
'data-testid': 'remote-files-upload',
disabled: !hostId || !root,
onClick: () => setUploadOpen(true)
},
h(Icon, { name: 'chevronUp', size: 14 }),
h('span', { className: 'sshR-files-upload-label' }, t('transfers.upload'))
)
)
return h('div', { className: 'dsh-ssh-files', 'data-dsh-ssh-files': root },
h('div', { className: 'dsh-ssh-files-tree' },
actions,
uploadOpen
? h(TransferUploadPanel, {
hostId,
remoteDir: root,
onClose: () => setUploadOpen(false)
})
: null,
h('div', {
role: 'tree',
'aria-label': t('files.title'),
'aria-busy': treeBusy ? 'true' : undefined,
onKeyDown: onTreeKeyDown
}, rows)
),
h('div', { className: 'dsh-ssh-files-queue' },
h(TransferQueue, {
hostId,
onOpenFiles: () => setUploadOpen(true)
})
)
)
}
function RemoteFileToolbar(props) {
const stat = props.stat
const sizeText = stat && stat.size != null ? fmtBytes(stat.size) : '—'
const mtime = stat?.mtime ? String(stat.mtime) : ''
const mtimeText = mtime ? fmtRelative(mtime) : ''
const mtimeTitle = mtime ? new Date(mtime).toLocaleString() : ''
const showEditor = props.hostKind === 'ssh' || props.editing
const editorLabel = props.editing ? t('editor.editing') : t('editor.openShort')
const editorTitle = props.editing ? t('editor.editing') : (props.editBlock || t('editor.open'))
const editorDisabled = props.busy || (!props.editing && Boolean(props.editBlock))
return h('div', { className: 'sshR-files-toolbar' },
h('div', { className: 'sshR-files-toolbar-path' },
h('span', { className: 'sshR-files-toolbar-icon' }, h(Icon, { name: 'file', size: 14 })),
h(PathLabel, { path: props.path, title: props.path, mono: true, copy: true, className: 'sshR-files-toolbar-name' })
),
h('div', { className: 'sshR-files-toolbar-meta' },
h('span', { className: 'sshR-files-toolbar-size' }, sizeText),
mtimeText ? h('span', { className: 'sshR-files-toolbar-dot' }, '·') : null,
mtimeText ? h('span', { className: 'sshR-files-toolbar-time', title: mtimeTitle || mtime }, mtimeText) : null
),
h('div', { className: 'sshR-files-toolbar-actions' },
h(Btn, {
kind: 'ghost',
size: 'sm',
className: 'sshR-files-tool-btn',
title: t('files.reload'),
'aria-label': t('files.reload'),
disabled: props.busy,
onClick: props.onReload
}, h(Icon, { name: 'rotate', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, t('files.reload'))),
h(Btn, {
kind: 'ghost',
size: 'sm',
className: 'sshR-files-tool-btn',
title: t('files.download'),
'aria-label': t('files.download'),
disabled: props.busy,
onClick: props.onDownload
}, h(Icon, { name: 'box', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, t('files.download'))),
showEditor
? h(Btn, {
kind: props.editing ? 'primary' : 'ghost',
size: 'sm',
className: 'sshR-files-tool-btn',
title: editorTitle,
'aria-label': editorTitle,
disabled: editorDisabled,
onClick: props.onEdit
}, h(Icon, { name: 'edit', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, editorLabel))
: null
)
)
}
function editStatusText(status) {
const state = status?.state || 'clean'
const outcome = String(status?.outcome || '')
if (state === 'saved') return t('editor.state.saved')
if (state === 'conflict') return t('editor.state.conflict')
if (state === 'error') {
if (outcome === 'unknown') return t('editor.state.unknown')
if (outcome === 'not-executed') return t('editor.state.notExecuted')
return t('editor.state.error', { message: status?.message || t('common.unknownError') })
}
return t('editor.state.clean')
}
const REMOTE_DIFF_MAX_ROWS = 400
const REMOTE_DIFF_REASONS = {
'not-in-conflict': 'editor.diffUnavailable',
'too-large': 'editor.diffTooLarge',
'binary': 'editor.diffBinary',
'no-baseline': 'editor.diffUnavailable'
}
function conflictDiffNotice(reason) {
const key = REMOTE_DIFF_REASONS[String(reason || '')]
return t(key || 'editor.diffUnavailable')
}
function conflictDiffLineNo(value) {
return Number.isFinite(value) ? String(value) : ''
}
function RemoteFileConflictDiff({ data, state }) {
const hunks = Array.isArray(data && data.hunks) ? data.hunks : []
const shown = hunks.slice(0, REMOTE_DIFF_MAX_ROWS)
const truncated = Boolean(data && data.truncated === true) || hunks.length > shown.length
const beforeLines = Number(data && data.baselineLines)
const afterLines = Number(data && data.remoteLines)
const lines = Number.isFinite(beforeLines) && Number.isFinite(afterLines)
? h('div', { className: 'sshR-files-diff-hint' },
t('editor.diffLines', { before: beforeLines, after: afterLines }))
: null
let body = null
if (state === 'loading') {
body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffLoading'))
} else if (state === 'failed') {
body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffFailed'))
} else if (!data || data.available !== true) {
body = h('div', { className: 'sshR-files-diff-note' }, conflictDiffNotice(data && data.reason))
} else if (shown.length === 0) {
body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffEmpty'))
} else {
body = h('div', { className: 'sshR-files-diff-hunks' },
shown.map((hunk, index) => h('div', {
key: index,
className: 'sshR-files-diff-row',
'data-op': String((hunk && hunk.op) || 'ctx')
},
h('span', { className: 'sshR-files-diff-no' }, conflictDiffLineNo(hunk && hunk.before)),
h('span', { className: 'sshR-files-diff-no' }, conflictDiffLineNo(hunk && hunk.after)),
h('span', { className: 'sshR-files-diff-text' }, String((hunk && hunk.text) || ''))
))
)
}
return h('div', { className: 'sshR-files-diff' },
h('div', { className: 'sshR-files-diff-hint' }, t('editor.diffHint')),
lines,
truncated
? h('div', { className: 'sshR-files-diff-hint' }, t('editor.diffTruncated', { count: shown.length }))
: null,
body
)
}
function RemoteFileConflictSummary({ edit, conflict, onOpenDir }) {
const [diffOpen, setDiffOpen] = useState(false)
const [diff, setDiff] = useState(null)
const [diffState, setDiffState] = useState('idle')
const mountedRef = useRef(true)
useEffect(() => {
mountedRef.current = true
return () => { mountedRef.current = false }
}, [])
if (!conflict) return null
const localSize = Number(conflict.localSize)
const remoteSize = Number(conflict.remoteSize)
const remoteTime = Number(conflict.remoteMtimeMs)
const toggleDiff = async () => {
if (diffOpen) {
setDiffOpen(false)
setDiff(null)
setDiffState('idle')
return
}
setDiffOpen(true)
setDiff(null)
const editId = String((edit && edit.editId) || '')
if (!editId) {
setDiffState('failed')
return
}
setDiffState('loading')
try {
const data = await api('GET', `/ssh-remote/files/conflict-diff?editId=${encodeURIComponent(editId)}`)
if (!mountedRef.current) return
setDiff(data || null)
setDiffState('ready')
} catch {
if (!mountedRef.current) return
setDiff(null)
setDiffState('failed')
}
}
return h('div', { className: 'sshR-files-conflict' },
h('div', { className: 'sshR-files-conflict-row' },
h('span', { className: 'sshR-files-conflict-label' }, t('editor.localLabel')),
h('span', { className: 'sshR-files-conflict-value' },
`${remotePathBase(edit.localName || '')} · ${Number.isFinite(localSize) ? fmtBytes(localSize) : '—'} · ${shortSha(conflict.localSha256)}`)
),
h('div', { className: 'sshR-files-conflict-row' },
h('span', { className: 'sshR-files-conflict-label' }, t('editor.remoteLabel')),
h('span', {
className: 'sshR-files-conflict-value',
title: Number.isFinite(remoteTime) && remoteTime > 0 ? new Date(remoteTime).toLocaleString() : ''
}, `${Number.isFinite(remoteSize) ? fmtBytes(remoteSize) : '—'} · ${shortSha(conflict.remoteSha256)}`)
),
h('div', { className: 'sshR-files-conflict-row' },
h('span', { className: 'sshR-files-editbar-text' }, t('editor.conflictNote'))
),
h('div', { className: 'sshR-files-conflict-actions' },
h('button', {
type: 'button',
className: 'sshR-files-tool-btn sshR-files-diff-toggle',
'data-testid': 'file-conflict-diff-toggle',
'aria-expanded': diffOpen ? 'true' : 'false',
title: diffOpen ? t('editor.diffHide') : t('editor.diffToggle'),
onClick: () => { void toggleDiff() }
}, diffOpen ? t('editor.diffHide') : t('editor.diffToggle')),
onOpenDir
? h(Btn, { size: 'sm', kind: 'ghost', onClick: onOpenDir }, t('editor.openDir'))
: null
),
diffOpen ? h(RemoteFileConflictDiff, { data: diff, state: diffState }) : null
)
}
function RemoteFileEditBar(props) {
const status = props.status || { state: 'clean' }
const state = status.state || 'clean'
const outcome = String(status.outcome || '')
const unknown = state === 'error' && outcome === 'unknown'
const tone = state === 'error' ? 'error' : state === 'conflict' ? 'warn' : state === 'saved' ? 'success' : 'neutral'
const time = state === 'conflict' || state === 'error' ? '' : fileClock(status.lastSyncedAt)
const editor = props.edit?.editor || {}
const localName = String(props.edit?.localName || '')
const showSave = state !== 'error' && state !== 'conflict'
const showConflictActions = state === 'conflict'
const showRetry = state === 'error'
const retryLabel = unknown ? t('editor.recheck') : t('editor.retry')
return h('div', { className: 'sshR-files-editbar', 'data-state': state },
h('div', { className: 'sshR-files-editbar-main' },
h(StateDot, { tone, size: 8 }),
h('span', { className: 'sshR-files-editbar-text' }, editStatusText(status)),
time ? h('span', { className: 'sshR-files-editbar-time' }, `· ${time}`) : null,
h('span', { className: 'sshR-files-editbar-local' },
`${editor.name || t('editor.localEditorFallback')}${localName ? ` · ${localName}` : ''}`),
h('div', { className: 'sshR-files-editbar-actions' },
showSave
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onSave }, t('editor.save'))
: null,
showConflictActions
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onOverwrite }, t('editor.overwriteRemote'))
: null,
showConflictActions
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onDiscard }, t('editor.discardLocal'))
: null,
showRetry
? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onRetry }, retryLabel)
: null,
h(Btn, { size: 'sm', kind: 'ghost', disabled: props.busy, onClick: props.onStop }, t('editor.stop'))
)
),
state === 'conflict'
? h(RemoteFileConflictSummary, { edit: props.edit, conflict: (props.status?.conflict) || null, onOpenDir: props.onOpenDir })
: state === 'error'
? h('div', { className: 'sshR-files-edit-error' },
h(ErrorRow, {
message: unknown ? t('editor.unknownDetail') : (status.message || t('common.unknownError')),
detail: localizedHint(status),
code: status.code || '',
onRetry: () => props.onRetry(),
retryLabel
})
)
: null
)
}
function RemoteEditorSettingsDialog({ open, onClose, onSaved }) {
const [value, setValue] = useState('')
const [loading, setLoading] = useState(false)
const [saving, setSaving] = useState(false)
const [error, setError] = useState(null)
useEffect(() => {
if (!open) return undefined
let alive = true
setError(null)
setLoading(true)
void api('GET', '/ssh-remote/settings')
.then((data) => {
if (alive) setValue(String(data?.settings?.localEditor || ''))
})
.catch((failure) => {
if (alive) setError(errorMessage(failure))
})
.finally(() => {
if (alive) setLoading(false)
})
return () => { alive = false }
}, [open])
const save = async () => {
if (saving) return
setSaving(true)
setError(null)
try {
await api('POST', '/ssh-remote/settings', { settings: { localEditor: String(value || '').trim() } })
if (onSaved) onSaved()
} catch (failure) {
setError(errorMessage(failure))
} finally {
setSaving(false)
}
}
if (!open) return null
return h(Modal, {
open: true,
title: t('editor.settingsTitle'),
subtitle: t('editor.settingsSubtitle'),
width: 480,
onClose,
footer: h('div', { className: 'sshR-files-settings-actions' },
h(Btn, { kind: 'outline', disabled: saving || loading, onClick: onClose }, t('common.cancel')),
h(Btn, { kind: 'primary', loading: saving, disabled: loading, onClick: () => void save() }, t('common.save'))
)
},
loading ? h('p', { className: 'dsh-ssh-files-note' }, t('files.loading')) : null,
h(Field, { label: t('editor.settingsLabel'), hint: t('editor.settingsHint') },
h(Input, {
value,
placeholder: t('editor.settingsPlaceholder'),
autoFocus: true,
disabled: loading,
onChange: (next) => setValue(next)
})
),
error ? h(ErrorRow, { message: error, className: 'sshR-files-edit-error' }) : null
)
}
function RemoteFilePreviewBody(props) {
const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILE_PREFIX)
const hostId = coords?.hostId || ''
const path = coords?.path || ''
const [state, setState] = useState({ status: 'loading' })
const [hostKind, setHostKind] = useState('')
const [edit, setEdit] = useState(null)
const [status, setStatus] = useState(null)
const [busy, setBusy] = useState(false)
const [actionError, setActionError] = useState(null)
const [settingsOpen, setSettingsOpen] = useState(false)
const [stopConfirmOpen, setStopConfirmOpen] = useState(false)
const [tick, setTick] = useState(0)
const visible = useVisibility()
const editIdRef = useRef('')
const sessionAddress = hostId && path ? remoteFileAddress(hostId, path) : ''
useEffect(() => {
ensureFilesCloseHandler()
}, [])
useEffect(() => {
if (!hostId || !path) {
setState({ status: 'failed', error: t('files.failed') })
return undefined
}
let alive = true
setState({ status: 'loading' })
void api('GET', `/ssh-remote/files/preview?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}&maxBytes=${REMOTE_FILE_LIMIT}`)
.then((data) => {
if (!alive) return
const statFields = previewToolbarStat(data)
setState({
status: 'ready',
text: data.text || '',
truncated: data.truncated === true,
binary: data.binary === true,
bytes: Number(data.bytes) || 0,
size: statFields.size,
mtime: statFields.mtime
})
})
.catch((failure) => {
if (!alive) return
if (failure.code === 'file-is-directory') setState({ status: 'directory' })
else setState({ status: 'failed', error: fileFailureText(failure), code: failure.code || '' })
})
return () => { alive = false }
}, [hostId, path, tick])
useEffect(() => {
if (!hostId) return undefined
let alive = true
void api('GET', '/ssh-remote/hosts')
.then((data) => {
if (!alive) return
const row = (data.hosts || []).find((candidate) => String(candidate.id) === hostId)
setHostKind(String(row?.kind || ''))
})
.catch(() => {
})
return () => { alive = false }
}, [hostId])
useEffect(() => {
editIdRef.current = ''
setEdit(null)
setStatus(null)
setActionError(null)
setStopConfirmOpen(false)
return () => {
const editId = editIdRef.current
editIdRef.current = ''
if (!editId) return
if (sessionAddress) activeFileEdits.delete(sessionAddress)
void api('POST', '/ssh-remote/files/stop-edit', { editId }).catch(() => {})
}
}, [sessionAddress])
useEffect(() => {
if (!edit || !visible) return undefined
let alive = true
const poll = async () => {
try {
const data = await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(edit.editId)}`)
if (alive) setStatus(data)
} catch (failure) {
if (alive) setStatus((prev) => ({ ...(prev || {}), state: 'error', message: failure.message }))
}
}
void poll()
const timer = setInterval(() => {
void poll().catch((error) => pollFailure(error, 'files'))
}, REMOTE_EDIT_POLL_MS)
return () => { alive = false; clearInterval(timer) }
}, [edit, visible])
const loadEditStatus = async (editId) => {
try {
return await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(editId)}`)
} catch {
return null
}
}
const openEditor = async () => {
if (busy) return
if (edit) {
try {
const data = await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(edit.editId)}`)
setStatus(data)
} catch {
}
return
}
if (hostKind !== 'ssh') return
setBusy(true)
setActionError(null)
try {
const data = await api('POST', '/ssh-remote/files/open-local', { hostId, path })
const record = {
editId: data.editId,
editor: data.editor || {},
localName: remotePathBase(data.localPath || path),
name: remotePathBase(data.localPath || path),
baseline: data.baseline || {}
}
setEdit(record)
editIdRef.current = String(data.editId || '')
setStatus({
state: 'clean',
message: '',
lastSyncedAt: new Date().toISOString(),
remoteMtimeMs: data.mtime ?? null,
baseline: data.baseline || {},
conflict: null
})
if (sessionAddress) activeFileEdits.set(sessionAddress, data.editId)
ensureFilesCloseHandler()
showFilesNotice(t('editor.notice.opened', { name: record.editor.name || t('editor.localEditorFallback') }))
} catch (failure) {
setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}
const saveToRemote = async (force) => {
if (!edit || busy) return
const editId = edit.editId
setBusy(true)
setActionError(null)
try {
const data = await api('POST', '/ssh-remote/files/upload', { editId, force: force === true })
setStatus((prev) => ({
...(prev || {}),
state: data.state || 'saved',
outcome: '',
code: '',
hint: '',
hintEn: '',
message: '',
lastSyncedAt: data.savedAt || new Date().toISOString(),
remoteMtimeMs: data.remoteMtimeMs ?? prev?.remoteMtimeMs ?? null,
conflict: null
}))
} catch (failure) {
const latest = await loadEditStatus(editId)
if (latest) {
setStatus(latest)
} else if (failure.code === 'file-remote-changed') {
setStatus((prev) => ({
...(prev || {}),
state: 'conflict',
outcome: '',
message: failure.message,
conflict: {
localSha256: failure.localSha256 || '',
localSize: failure.localSize ?? prev?.conflict?.localSize,
remoteSha256: failure.remoteSha256 ?? prev?.conflict?.remoteSha256,
remoteMtimeMs: failure.remoteMtimeMs ?? null,
remoteSize: failure.remoteSize ?? null
}
}))
} else {
setStatus((prev) => ({
...(prev || {}),
state: 'error',
outcome: String(failure.outcome || ''),
message: failure.message,
code: failure.code || '',
hint: failure.hint || '',
hintEn: ''
}))
}
if (!latest) setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}
const discardLocal = async () => {
if (!edit || busy) return
const editId = edit.editId
setBusy(true)
setActionError(null)
try {
const data = await api('POST', '/ssh-remote/files/discard-local', { editId })
setStatus(data)
showFilesNotice(t('editor.notice.discarded'))
} catch (failure) {
const latest = await loadEditStatus(editId)
if (latest) setStatus(latest)
else setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}
const stopEditing = async () => {
if (!edit || busy) return
const editId = edit.editId
editIdRef.current = ''
setBusy(true)
try {
await api('POST', '/ssh-remote/files/stop-edit', { editId })
} catch {
}
if (sessionAddress) activeFileEdits.delete(sessionAddress)
setEdit(null)
setStatus(null)
setActionError(null)
setBusy(false)
showFilesNotice(t('editor.notice.stopped'))
}
const requestStop = () => {
if (!edit || busy) return
if (editorStopNeedsConfirm(status)) {
setStopConfirmOpen(true)
return
}
void stopEditing()
}
const reload = () => {
if (busy) return
setTick((value) => value + 1)
}
const download = async () => {
if (busy) return
setBusy(true)
setActionError(null)
try {
await downloadRemoteFile(hostId, path, remotePathBase(path))
} catch (failure) {
setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
} finally {
setBusy(false)
}
}
const editBlock = (() => {
if (!hostId || !path) return t('editor.sshOnly')
if (hostKind !== 'ssh') return t('editor.sshOnly')
if (state.status === 'ready' && Number.isFinite(state.size) && state.size > REMOTE_EDIT_MAX_BYTES) return t('editor.tipTooLarge')
if (state.status === 'ready' && state.binary === true) return t('editor.tipBinary')
return ''
})()
const head = h(RemoteFileToolbar, {
path,
stat: state.status === 'ready' ? { size: state.size, mtime: state.mtime } : null,
hostKind,
editing: Boolean(edit),
busy,
editBlock,
onReload: reload,
onDownload: () => void download(),
onEdit: () => void openEditor()
})
const statusBar = edit
? h(RemoteFileEditBar, {
edit,
status,
busy,
onSave: () => void saveToRemote(false),
onOverwrite: () => void saveToRemote(true),
onDiscard: () => void discardLocal(),
onRetry: () => void saveToRemote(false),
onStop: () => requestStop(),
onOpenDir: () => openRemoteDirectory(hostId, path)
})
: null
const errorRow = actionError
? h('div', { className: 'sshR-files-edit-error' },
h(ErrorRow, {
message: actionError.message,
detail: actionError.detail,
code: actionError.code,
onDismiss: () => setActionError(null)
}),
actionError.code === 'editor-unavailable'
? h(Btn, { size: 'sm', kind: 'outline', onClick: () => setSettingsOpen(true) }, t('editor.openSettings'))
: null
)
: null
const settings = h(RemoteEditorSettingsDialog, {
open: settingsOpen,
onClose: () => setSettingsOpen(false),
onSaved: () => {
setSettingsOpen(false)
void openEditor()
}
})
const stopConfirm = h(Modal, {
open: stopConfirmOpen,
title: t('editor.stopConfirmTitle'),
subtitle: t('editor.stopConfirmBody'),
width: 420,
onClose: () => setStopConfirmOpen(false),
footer: h('div', { className: 'sshR-files-settings-actions' },
h(Btn, { kind: 'outline', disabled: busy, onClick: () => setStopConfirmOpen(false) }, t('editor.stopConfirmKeep')),
h(Btn, {
kind: 'danger',
disabled: busy,
onClick: () => {
setStopConfirmOpen(false)
void stopEditing()
}
}, t('editor.stopConfirmStop'))
)
})
if (state.status === 'loading') {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.loading')))
}
if (state.status === 'failed') {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h(ErrorRow, {
message: state.error || t('files.failed'),
code: state.code || '',
onRetry: reload,
retryLabel: t('files.retry')
})
)
}
if (state.status === 'directory') {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.directory')))
}
if (state.binary) {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.binary')))
}
if (!state.text && state.bytes === 0) {
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
h('p', { className: 'dsh-ssh-files-note' }, t('files.emptyFile')))
}
return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
state.truncated ? h('p', { className: 'dsh-ssh-files-note' }, t('files.truncated')) : null,
h('pre', { className: 'dsh-ssh-file-code' }, state.text || '')
)
}
function openWorkspaceFiles(workspace) {
const nativeId = String(workspace?.nativeWorkspaceId || '')
if (!nativeId) return false
try {
const ui = runtimeCtx?.get?.('uiWorkspace')
if (ui && typeof ui.openWorkspace === 'function') ui.openWorkspace(nativeId)
} catch {
}
let right = null
try { right = runtimeCtx?.get?.('sidebarRight') } catch { right = null }
if (!right || (typeof right.openTab !== 'function' && typeof right.openResource !== 'function')) {
showFilesNotice(t('files.unavailable'))
return true
}
const hostId = String(workspace.hostId || '')
const remotePath = String(workspace.remotePath || '')
if (!hostId || !remotePath) {
showFilesNotice(t('files.unavailable'))
return false
}
ensureFilesTimerDisposer()
let attempts = 0
const retry = () => {
attempts += 1
if (attempts < 12) scheduleFilesTimer(show, 120)
else showFilesNotice(t('files.unavailable'))
}
const show = () => {
if (!remoteFilesTabReady) {
retry()
return
}
try {
if (typeof right.openResource === 'function') {
right.openResource(remoteFilesAddress(hostId, remotePath), { kind: REMOTE_FILES_KIND })
} else {
right.openTab(REMOTE_FILES_KIND, { params: { hostId, path: remotePath } })
}
} catch {
retry()
}
}
scheduleFilesTimer(show, 120)
return true
}
Object.assign(DICT.zh, { 'row.menuActionFailed': '操作失败，请重试' })
Object.assign(DICT.en, { 'row.menuActionFailed': 'Action failed. Try again.' })
const ROW_DEVICE_ICON_SHAPES = {
ssh: [['path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }]],
wsl: [['rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }], ['path', { d: 'M8 21h8' }], ['path', { d: 'M12 17v4' }]],
docker: [['path', { d: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z' }], ['path', { d: 'm3.3 7 8.7 5 8.7-5' }], ['path', { d: 'M12 22V12' }]]
}
function rowDeviceKind(host) {
return host?.kind === 'wsl' || host?.kind === 'docker' ? host.kind : 'ssh'
}
const rowIconDecorations = new WeakMap()
function restoreRowDeviceIcon(row) {
const decoration = rowIconDecorations.get(row)
if (!decoration) return
if (decoration.overlay?.parentNode) decoration.overlay.remove()
for (const nativeIcon of decoration.nativeIcons || []) {
if (nativeIcon.style.opacity === '0') nativeIcon.style.opacity = decoration.nativeOpacity.get(nativeIcon) ?? ''
}
if (decoration.slot.style.position === 'relative') decoration.slot.style.position = decoration.originalPosition
if (decoration.slot.style.getPropertyValue?.('display') === 'inline-flex') {
if (decoration.originalDisplay) decoration.slot.style.setProperty('display', decoration.originalDisplay, decoration.originalDisplayPriority)
else decoration.slot.style.removeProperty('display')
}
rowIconDecorations.delete(row)
}
function restoreVisibleRowDeviceIcons(keepIds = new Set()) {
const rows = new Set(document.querySelectorAll('[data-dsh-ssh-row]'))
for (const overlay of document.querySelectorAll('[data-dsh-ssh-device-icon]')) {
const row = overlay.closest('[data-row-key^="workspace:"]')
if (row) rows.add(row)
else overlay.remove()
}
for (const row of rows) {
const key = row.getAttribute('data-row-key') || ''
const nativeId = key.startsWith('workspace:') ? key.slice('workspace:'.length) : ''
if (!keepIds.has(nativeId)) restoreRowDeviceIcon(row)
}
}
function restoreDetachedRowDeviceIcons(records) {
for (const record of records) {
for (const node of record.removedNodes || []) {
if (node.nodeType !== 1) continue
if (node.matches?.('[data-dsh-ssh-row]')) restoreRowDeviceIcon(node)
for (const row of node.querySelectorAll?.('[data-dsh-ssh-row]') || []) restoreRowDeviceIcon(row)
}
}
}
function decorateRowDeviceIcon(row, slot, host) {
const kind = rowDeviceKind(host)
let decoration = rowIconDecorations.get(row)
if (decoration && decoration.slot !== slot) {
restoreRowDeviceIcon(row)
decoration = null
}
const nativeIcons = [...slot.querySelectorAll(':scope > svg:not([data-dsh-ssh-device-icon])')]
if (!nativeIcons.length) {
restoreRowDeviceIcon(row)
return null
}
if (!decoration) {
decoration = {
slot,
nativeIcons: new Set(),
nativeOpacity: new WeakMap(),
originalPosition: slot.style.position,
originalDisplay: slot.style.getPropertyValue?.('display') ?? slot.style.display ?? '',
originalDisplayPriority: slot.style.getPropertyPriority?.('display') || '',
overlay: null
}
rowIconDecorations.set(row, decoration)
}
for (const nativeIcon of decoration.nativeIcons) {
if (nativeIcon.parentNode === slot) continue
if (nativeIcon.style.opacity === '0') nativeIcon.style.opacity = decoration.nativeOpacity.get(nativeIcon) ?? ''
decoration.nativeIcons.delete(nativeIcon)
}
for (const nativeIcon of nativeIcons) {
if (!decoration.nativeOpacity.has(nativeIcon)) decoration.nativeOpacity.set(nativeIcon, nativeIcon.style.opacity ?? '')
decoration.nativeIcons.add(nativeIcon)
if (nativeIcon.style.opacity !== '0') nativeIcon.style.opacity = '0'
}
if (!slot.style.position || slot.style.position === 'static') slot.style.position = 'relative'
if (slot.style.getPropertyValue('display') !== 'inline-flex' || slot.style.getPropertyPriority('display') !== 'important') {
slot.style.setProperty('display', 'inline-flex', 'important')
}
let svg = slot.querySelector(':scope > [data-dsh-ssh-device-icon]')
if (svg?.getAttribute('data-dsh-ssh-device-icon') === kind) {
decoration.overlay = svg
return svg
}
if (svg) svg.remove()
svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
svg.setAttribute('data-dsh-ssh-device-icon', kind)
svg.setAttribute('viewBox', '0 0 24 24')
svg.setAttribute('width', '16')
svg.setAttribute('height', '16')
svg.setAttribute('fill', 'none')
svg.setAttribute('stroke', 'currentColor')
svg.setAttribute('stroke-width', '2')
svg.setAttribute('stroke-linecap', 'round')
svg.setAttribute('stroke-linejoin', 'round')
svg.setAttribute('aria-hidden', 'true')
svg.style.position = 'absolute'
svg.style.inset = '0'
svg.style.margin = 'auto'
svg.style.pointerEvents = 'none'
const namespace = 'http://www.w3.org/2000/svg'
for (const [tag, attrs] of ROW_DEVICE_ICON_SHAPES[kind]) {
const child = document.createElementNS(namespace, tag)
for (const [name, value] of Object.entries(attrs)) child.setAttribute(name, String(value))
svg.appendChild(child)
}
slot.appendChild(svg)
decoration.overlay = svg
return svg
}
function nativeWorkspaceOrder() {
try {
const items = runtimeCtx?.get?.('workspaces')?.list?.getSnapshot?.()?.items || []
return Array.isArray(items) ? items.map((row) => String(row.workspaceId || '')) : []
} catch {
return []
}
}
async function setRowPinned(workspace, pinned) {
const id = String(workspace?.id || '')
if (!id) return false
if (pinned && workspace.nativeWorkspaceId) {
try {
const order = nativeWorkspaceOrder()
const first = order.find((rowId) => rowId && rowId !== String(workspace.nativeWorkspaceId))
const controller = runtimeCtx?.get?.('workspaces')
if (first && controller && typeof controller.insertBefore === 'function') {
await controller.insertBefore(String(workspace.nativeWorkspaceId), first)
}
} catch (error) {
console.warn('[dsh-ssh-remote] workspace reorder failed', error)
}
}
try {
await api('POST', '/ssh-remote/workspaces/pin', { id, pinned })
await loadRowMeta(true)
scheduleRowDecorate(true)
return true
} catch (error) {
console.warn('[dsh-ssh-remote] pin state failed', error)
return false
}
}
function rowSetButtonHidden(button, hidden) {
if (!button) return
button.hidden = hidden
if (hidden) button.style.setProperty('display', 'none')
else button.style.removeProperty('display')
}
const NATIVE_WORKSPACE_MENU_ID = 'ssh-remote.workspace'
function nativeMenuPathKey(path) {
return String(path || '').trim().replace(/[\\/]+$/u, '').replace(/\\/gu, '/').toLowerCase()
}
function nativeMenuWorkspace(target) {
const nativeId = String(target?.workspaceId || '')
const list = Array.isArray(rowMeta.workspaces) ? rowMeta.workspaces : []
if (nativeId) {
const byId = list.find((workspace) => String(workspace.nativeWorkspaceId || '') === nativeId
&& workspace.nativeHidden !== true)
if (byId) return byId
}
const anchor = nativeMenuPathKey(target?.path)
if (!anchor) return null
return list.find((workspace) => workspace.nativeHidden !== true
&& nativeMenuPathKey(workspace.anchorPath) === anchor) || null
}
function nativeWorkspaceMenuActions(target) {
const workspace = nativeMenuWorkspace(target)
if (!workspace) return []
const host = rowMeta.hosts.find((row) => String(row.id) === String(workspace.hostId)) || null
const online = workspaceStatusView(workspace, host).online
const actions = []
if (online && String(workspace.remotePath || '')) {
actions.push({
id: 'sshRemote.openTerminal',
label: t('row.openTerminal'),
run: () => { openWorkspaceTerminal(workspace) }
})
}
if (online) {
actions.push({
id: 'sshRemote.newTask',
label: t('row.newTask'),
failureLabel: t('row.menuActionFailed'),
run: () => {
if (!startNativeSession(workspace.nativeWorkspaceId)) throw new Error(t('row.menuActionFailed'))
}
})
actions.push({
id: 'sshRemote.files',
label: t('row.viewFiles'),
run: () => { openWorkspaceFiles(workspace) }
})
}
if (host) {
actions.push({
id: 'sshRemote.deviceSettings',
label: t('row.deviceSettings'),
separatorBefore: online,
run: () => { openDeviceSettings(host.id) }
})
}
if (String(workspace.remotePath || '').trim()) {
actions.push({
id: 'sshRemote.copyPath',
label: t('row.copyRemotePath'),
failureLabel: t('row.menuActionFailed'),
run: () => copyWorkspaceRemotePath(workspace)
})
}
const pinned = workspace.pinned === true
actions.push({
id: 'sshRemote.rename',
label: t('row.edit'),
run: () => rowDialogFlow.request(workspace, 'rename')
})
actions.push({
id: 'sshRemote.pin',
label: pinned ? t('row.unpin') : t('row.pin'),
failureLabel: t('row.menuActionFailed'),
run: async () => {
if (!await setRowPinned(workspace, !pinned)) throw new Error(t('row.menuActionFailed'))
}
})
actions.push({
id: 'sshRemote.hide',
label: t('row.hideFromSidebar'),
failureLabel: t('row.menuActionFailed'),
run: async () => {
await api('POST', '/ssh-remote/workspaces/action', { op: 'hide', id: workspace.id })
await loadRowMeta(true)
scheduleRowDecorate(true)
}
})
actions.push({
id: 'sshRemote.delete',
label: t('row.delete'),
danger: true,
separatorBefore: true,
run: () => rowDialogFlow.request(workspace, 'remove')
})
return actions
}
function installNativeWorkspaceMenu(ctx) {
let disposed = false
let timer = null
let unregister = null
let attempts = 0
const readMenus = () => {
try {
return ctx?.contextMenus || ctx?.get?.('contextMenus') || null
} catch {
return null
}
}
const attempt = () => {
if (disposed || unregister) return
const menus = readMenus()
if (!menus || typeof menus.register !== 'function') {
attempts += 1
if (attempts < 40 && typeof setTimeout === 'function') {
timer = setTimeout(attempt, 250)
} else {
console.warn('[dsh-ssh-remote] contextMenus unavailable; the workspace menu extension stays off')
}
return
}
try {
const dispose = menus.register({
id: NATIVE_WORKSPACE_MENU_ID,
target: 'workspace',
order: 150,
resolve: (target) => nativeWorkspaceMenuActions(target)
})
unregister = typeof dispose === 'function' ? dispose : () => {}
} catch (error) {
console.warn('[dsh-ssh-remote] workspace menu registration failed', error)
}
}
attempt()
return () => {
disposed = true
if (timer) clearTimeout(timer)
timer = null
if (unregister) {
const dispose = unregister
unregister = null
try { dispose() } catch {   }
}
}
}
function rowTerminalActionButton(row) {
const label = t('row.openTerminal')
const button = document.createElement('button')
button.type = 'button'
button.className = 'dsh-ssh-row-btn'
button.title = label
button.setAttribute('aria-label', label)
button.setAttribute('data-dsh-ssh-action', 'terminal')
button.addEventListener('click', (event) => {
event.preventDefault()
event.stopPropagation()
const currentWorkspace = row.__dshSshWorkspace
if (currentWorkspace) openWorkspaceTerminal(currentWorkspace)
})
button.appendChild(rowActionIconNode('terminal', 14) || rowActionFallbackIcon('terminal'))
return button
}
function decorateRemoteRow(row, workspace) {
const children = Array.from(row.children)
const folderSlot = children.find((node) => node.querySelector?.(':scope > svg:not([data-dsh-ssh-device-icon])')) || null
let projectText = children[2] === folderSlot ? null : children[2]
if (!projectText || !projectText.querySelector('span')) {
projectText = children.find((node) => node.tagName === 'SPAN'
&& node.querySelector('span')
&& node.textContent === workspace.name) || null
}
if (!folderSlot || !projectText) return
row.setAttribute('data-dsh-ssh-row', workspace.id)
const chevronSlot = children[1]
if (chevronSlot) chevronSlot.classList.add('dsh-ssh-chevron')
projectText.classList.add('dsh-ssh-project-text')
const nativeActions = children[3]
if (nativeActions) nativeActions.classList.add('dsh-ssh-native-actions')
const host = rowMeta.hosts.find((row) => row.id === workspace.hostId) || null
decorateRowDeviceIcon(row, folderSlot, host)
const iconKind = rowDeviceKind(host)
const view = workspaceStatusView(workspace, host)
const label = workspace.hostName || workspace.host || ''
const hideDeviceName = rowMeta.settings?.hideProjectDeviceNames === true
const statusText = view.label
const online = view.online
const signature = [
workspace.id,
workspace.name,
label,
hideDeviceName ? 1 : 0,
iconKind,
statusText,
online ? 1 : 0,
String(workspace.remotePath || '')
].join('|')
row.__dshSshWorkspace = workspace
const decorated = folderSlot.querySelector(':scope > [data-dsh-ssh-device-icon]')
&& folderSlot.querySelector(':scope > [data-dsh-ssh-device-icon]').getAttribute('data-dsh-ssh-device-icon') === iconKind
&& projectText.querySelector(':scope > .dsh-ssh-device')
&& projectText.querySelector(':scope > .dsh-ssh-status')
&& row.querySelector(':scope > .dsh-ssh-row-actions')
&& row.querySelector(':scope > .dsh-ssh-row-actions > button[data-dsh-ssh-action="terminal"]')
if (row.__dshSshSig === signature && decorated) return
row.__dshSshSig = signature
const title = projectText.firstElementChild
if (title) title.classList.add('dsh-ssh-row-title')
let device = projectText.querySelector(':scope > .dsh-ssh-device')
if (!device) {
device = document.createElement('span')
device.className = 'dsh-ssh-device'
projectText.appendChild(device)
}
if (device.textContent !== label) device.textContent = label
device.hidden = hideDeviceName
if (hideDeviceName) {
device.title = label
if (projectText.getAttribute('title') !== label) projectText.setAttribute('title', label)
} else if (projectText.getAttribute('title')) {
projectText.removeAttribute('title')
}
let status = projectText.querySelector(':scope > .dsh-ssh-status')
if (!status) {
status = document.createElement('span')
status.className = 'dsh-ssh-status'
projectText.appendChild(status)
}
if (status.textContent !== statusText) status.textContent = statusText
status.hidden = statusText === ''
let actions = row.querySelector(':scope > .dsh-ssh-row-actions')
if (!actions) {
actions = document.createElement('span')
actions.className = 'dsh-ssh-row-actions'
const terminalButton = rowTerminalActionButton(row)
const filesButton = rowActionButton('files', t('row.viewFiles'))
const newButton = rowActionButton('new', t('row.newTask'))
filesButton.addEventListener('click', (event) => {
event.preventDefault(); event.stopPropagation()
const currentWorkspace = row.__dshSshWorkspace
if (currentWorkspace) openWorkspaceFiles(currentWorkspace)
})
newButton.addEventListener('click', (event) => {
event.preventDefault(); event.stopPropagation()
const currentWorkspace = row.__dshSshWorkspace
if (currentWorkspace) startNativeSession(currentWorkspace.nativeWorkspaceId)
})
actions.appendChild(terminalButton)
actions.appendChild(filesButton)
actions.appendChild(newButton)
actions.__dshSshTerminalButton = terminalButton
actions.__dshSshFilesButton = filesButton
actions.__dshSshNewButton = newButton
row.appendChild(actions)
}
if (!actions.querySelector(':scope > button[data-dsh-ssh-action="terminal"]')) {
const terminalButton = rowTerminalActionButton(row)
actions.insertBefore(terminalButton, actions.children[0] || null)
actions.__dshSshTerminalButton = terminalButton
}
rowSetButtonHidden(actions.__dshSshTerminalButton, !online || !String(workspace.remotePath || ''))
rowSetButtonHidden(actions.__dshSshFilesButton, !online)
rowSetButtonHidden(actions.__dshSshNewButton, !online)
}
function decorateRemoteRows() {
const remote = rowMeta.workspaces.filter((workspace) => workspace.nativeWorkspaceId && workspace.nativeHidden !== true)
const byNativeId = new Map(remote.map((workspace) => [String(workspace.nativeWorkspaceId), workspace]))
restoreVisibleRowDeviceIcons(new Set(byNativeId.keys()))
if (remote.length === 0) return
for (const row of document.querySelectorAll('[data-row-key^="workspace:"]')) {
const key = row.getAttribute('data-row-key') || ''
const workspace = byNativeId.get(key.slice('workspace:'.length))
if (!workspace) continue
try {
decorateRemoteRow(row, workspace)
} catch {
}
}
}
function decorateCachedRemoteRowDeviceIcons() {
const remoteByNativeId = new Map(rowMeta.workspaces
.filter((workspace) => workspace.nativeWorkspaceId && workspace.nativeHidden !== true)
.map((workspace) => [String(workspace.nativeWorkspaceId), workspace]))
for (const row of document.querySelectorAll('[data-row-key^="workspace:"]')) {
const key = row.getAttribute('data-row-key') || ''
const workspace = remoteByNativeId.get(key.slice('workspace:'.length))
if (!workspace) continue
const slot = Array.from(row.children).find((node) => node.querySelector?.(':scope > svg:not([data-dsh-ssh-device-icon])'))
if (!slot) continue
const host = rowMeta.hosts.find((item) => item.id === workspace.hostId) || null
try { decorateRowDeviceIcon(row, slot, host) } catch {   }
}
}
let decorateScheduled = false
let decorateFrame = 0
let decorateStopped = false
function scheduleRowDecorate(force = false) {
if (decorateStopped) return
if (typeof document !== 'undefined' && document.hidden) return
if (decorateScheduled) return
decorateScheduled = true
const run = () => {
decorateScheduled = false
void loadRowMeta(force).then(() => {
try { decorateRemoteRows() } catch {   }
}).catch((error) => pollFailure(error, 'decorate'))
}
let fired = false
const once = () => {
if (fired || decorateStopped) return
fired = true
run()
}
const onFrame = () => {
decorateFrame = 0
once()
}
if (typeof requestAnimationFrame === 'function') decorateFrame = requestAnimationFrame(onFrame)
setTimeout(once, 50)
}
function isRemoteWorkspaceRowOrDescendant(node, remoteNativeIds) {
const selector = '[data-row-key^="workspace:"]'
const row = node?.matches?.(selector) ? node : node?.closest?.(selector)
const key = row?.getAttribute?.('data-row-key') || ''
return key.startsWith('workspace:') && remoteNativeIds.has(key.slice('workspace:'.length))
}
function containsRemoteWorkspaceRow(node, remoteNativeIds) {
const selector = '[data-row-key^="workspace:"]'
if (isRemoteWorkspaceRowOrDescendant(node, remoteNativeIds)) return true
return Array.from(node?.querySelectorAll?.(selector) || []).some((row) => isRemoteWorkspaceRowOrDescendant(row, remoteNativeIds))
}
function installRemoteRowDecorator() {
decorateStopped = false
decorateScheduled = false
let lastMutation = 0
let reconcilingRowIcons = false
const observer = new MutationObserver((records) => {
restoreDetachedRowDeviceIcons(records)
const remoteNativeIds = new Set(rowMeta.workspaces
.filter((workspace) => workspace.nativeWorkspaceId && workspace.nativeHidden !== true)
.map((workspace) => String(workspace.nativeWorkspaceId)))
if (remoteNativeIds.size === 0) return
const hasRemoteRowMutation = records.some((record) => {
if (record.type === 'attributes' && record.attributeName === 'style') {
const row = record.target.closest?.('[data-row-key^="workspace:"]')
const key = row?.getAttribute('data-row-key') || ''
return key.startsWith('workspace:') && remoteNativeIds.has(key.slice('workspace:'.length))
}
if (record.type !== 'childList') return false
if (containsRemoteWorkspaceRow(record.target, remoteNativeIds)) return true
return [...record.addedNodes, ...record.removedNodes]
.some((node) => containsRemoteWorkspaceRow(node, remoteNativeIds))
})
if (!hasRemoteRowMutation) return
if (!reconcilingRowIcons) {
reconcilingRowIcons = true
try { decorateCachedRemoteRowDeviceIcons() } finally { reconcilingRowIcons = false }
}
const now = Date.now()
if (now - lastMutation < 250) return
lastMutation = now
scheduleRowDecorate(false)
})
observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] })
const timer = setInterval(() => {
if (typeof document !== 'undefined' && document.hidden) return
if (rowMeta.hosts.length === 0 && rowMeta.workspaces.length === 0) return
try { scheduleRowDecorate(false) } catch (error) { pollFailure(error, 'decorate') }
}, 5000)
const onVisible = () => {
if (typeof document !== 'undefined' && !document.hidden) scheduleRowDecorate(true)
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
scheduleRowDecorate(true)
let stopHoverPatch = null
try {
if (typeof installHoverPathPatch === 'function') stopHoverPatch = installHoverPathPatch()
} catch (error) {
console.warn('[dsh-ssh-remote] hover path patch failed to install', error)
}
return () => {
decorateStopped = true
if (decorateFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(decorateFrame)
decorateFrame = 0
restoreDetachedRowDeviceIcons(observer.takeRecords())
observer.disconnect()
restoreVisibleRowDeviceIcons()
clearInterval(timer)
if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
if (typeof stopHoverPatch === 'function') {
try {
stopHoverPatch()
} catch {
}
}
}
}
async function waitForJob(jobId) {
let cursor = null
for (let attempt = 0; attempt < 600; attempt += 1) {
const data = await api('GET', jobPollUrl(jobId, cursor))
const job = data.job || data
cursor = job && job.incremental === true && typeof job.cursor === 'number' ? job.cursor : null
if (job && job.state && job.state !== 'running') {
if (job.state !== 'succeeded') throw new Error(job.error || t('row.removeFailed'))
return job
}
await new Promise((resolvePromise) => setTimeout(resolvePromise, 400))
}
throw new Error(t('row.removeFailed'))
}
function RenameRemoteDialog({ workspace, onClose }) {
const [name, setName] = useState(workspace.name || '')
const [busy, setBusy] = useState(false)
const [error, setError] = useState('')
const save = async () => {
const value = name.trim()
if (!value || busy) return
setBusy(true); setError('')
try {
await api('POST', '/ssh-remote/workspaces/rename', { id: workspace.id, name: value })
onClose()
scheduleRowDecorate(true)
} catch (err) {
setError(errorMessage(err))
} finally {
setBusy(false)
}
}
return h(Modal, {
title: t('row.renameTitle'),
onClose: busy ? undefined : onClose,
footer: h('div', { className: 'sshR-inline', style: { justifyContent: 'flex-end' } },
h(Btn, { onClick: onClose, disabled: busy }, t('common.cancel')),
h(Btn, { kind: 'primary', onClick: () => void save(), disabled: busy || !name.trim() }, t('common.save'))
)
},
h(Field, { label: t('row.name') },
h(Input, {
value: name,
onChange: setName,
onKeyDown: (event) => { if (event.key === 'Enter') void save() }
})
),
error ? h('div', { className: 'sshR-errorBox', style: { marginTop: 12 } }, error) : null
)
}
function RemoveRemoteDialog({ workspace, onClose }) {
const [busy, setBusy] = useState(false)
const [error, setError] = useState('')
const device = workspace.hostName || workspace.host || t('panel.title')
const remove = async () => {
if (busy) return
setBusy(true); setError('')
try {
const data = await api('POST', '/ssh-remote/workspaces/action', { op: 'remove', id: workspace.id })
if (data.jobId) await waitForJob(data.jobId)
onClose()
scheduleRowDecorate(true)
} catch (err) {
setError(errorMessage(err))
} finally {
setBusy(false)
}
}
return h(Modal, {
title: t('row.deleteTitle'),
onClose: busy ? undefined : onClose,
footer: h('div', { className: 'sshR-inline', style: { justifyContent: 'flex-end' } },
h(Btn, { onClick: onClose, disabled: busy }, t('common.cancel')),
h(Btn, { kind: 'danger', onClick: () => void remove(), disabled: busy }, busy ? t('row.deleting') : t('common.delete'))
)
},
h('p', { className: 'sshR-sub', style: { margin: '0 0 10px' } }, t('row.deleteBody', { device })),
h('p', { className: 'sshR-sub', style: { margin: 0 } }, workspace.name),
error ? h('div', { className: 'sshR-errorBox', style: { marginTop: 12 } }, error) : null
)
}
function RemoteRowDialogs() {
const [state, setState] = useState({ ...rowDialogFlow.snapshot })
useEffect(() => rowDialogFlow.subscribe(() => setState({ ...rowDialogFlow.snapshot })), [])
if (!state.open || !state.workspace) return null
if (state.mode === 'rename') {
return h(RenameRemoteDialog, { workspace: state.workspace, onClose: () => rowDialogFlow.close() })
}
return h(RemoveRemoteDialog, { workspace: state.workspace, onClose: () => rowDialogFlow.close() })
}
async function pickNativeLocalDirectory() {
try {
const desktop = globalThis.__DSH_DIRECTORY_PICKER__
if (desktop && typeof desktop.pick === 'function') {
const path = await desktop.pick()
return path ? { kind: 'picked', path } : { kind: 'cancelled' }
}
} catch (error) {
return { kind: 'error', error: errorMessage(error) }
}
try {
const workspace = runtimeCtx?.get?.('uiWorkspace')
if (workspace && typeof workspace.pickDirectory === 'function') {
const path = await workspace.pickDirectory()
return path ? { kind: 'picked', path } : { kind: 'cancelled' }
}
} catch (error) {
return { kind: 'error', error: errorMessage(error) }
}
return { kind: 'unavailable' }
}
function DirectoryFlow(props) {
const { open, onPicked, onCancel, openNativeWorkspace, defaultDeviceId } = props
if (!open) return null
return h(CreateProjectDialog, {
onClose: onCancel,
onLocalCreate: typeof onPicked === 'function' ? onPicked : null,
localAvailable: typeof onPicked === 'function',
openNativeWorkspace,
defaultDeviceId: defaultDeviceId || 'local'
})
}
function PanelIcon() {
return h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
h('rect', { x: 3, y: 4, width: 18, height: 6, rx: 2 }),
h('rect', { x: 3, y: 14, width: 18, height: 6, rx: 2 }),
h('path', { d: 'M7 7h.01M7 17h.01' }),
h('path', { d: 'M12 7h5M12 17h5' })
)
}
Object.assign(DICT.zh, {
'row.openTerminal': '在设备上打开终端',
'row.copyRemotePath': '复制远端路径',
'row.copiedRemotePath': '已复制路径',
'row.copyPathPending': '远端路径还未就绪，请稍后重试'
})
Object.assign(DICT.en, {
'row.openTerminal': 'Open terminal on device',
'row.copyRemotePath': 'Copy remote path',
'row.copiedRemotePath': 'Path copied',
'row.copyPathPending': 'Remote path is not ready yet, try again in a moment'
})
const HOVER_PATCH_ATTR = 'data-dsh-ssh-hover-patched'
const HOVER_PATCH_VALUE = 'remote-path'
const HOVER_MASK_ATTR = 'data-dsh-ssh-hover-masked'
const HOVER_TERMINAL_KIND = 'dsh-ssh-remote-terminal'
const HOVER_TERMINAL_PREFIX = 'dsh-resource://ssh-terminal/'
const HOVER_ANCHOR_MARK = /ssh-remote[\\/]+anchors[\\/]/iu
const HOVER_BARE_ID = /^[a-z0-9._-]{1,40}$/u
const HOVER_WS_ID = /^ws-[a-z0-9]{1,20}-[a-z0-9]{1,12}$/u
const HOVER_MAX_TEXT = 4096
const HOVER_MASK = '…'
const HOVER_RETRY_BASE_MS = 1200
const HOVER_RETRY_MAX_MS = 5000
const HOVER_RETRY_ATTEMPTS = 12
const hoverPatchState = {
installed: false,
active: false,
errors: 0,
version: '',
lastRefreshAt: 0,
observer: null,
retryTimer: null,
retryDelay: HOVER_RETRY_BASE_MS,
retryAttempts: 0,
retrying: false,
gaveUpLogged: false,
masked: new Set(),
terminalTimers: new Set(),
unsubscribeMeta: null,
onVisibility: null,
terminalInfoShown: false
}
function hoverEscapeRegExp(value) {
return String(value == null ? '' : value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}
function hoverSafeId(value) {
const text = String(value == null ? '' : value)
.toLowerCase()
.replace(/[^a-z0-9._-]+/gu, '-')
.replace(/^-+|-+$/gu, '')
.slice(0, 40)
return text || 'ws'
}
function hoverAnchorRegex(anchorPath) {
const text = String(anchorPath == null ? '' : anchorPath)
if (!text.trim()) return null
const source = text
.split(/([\\/]+)/u)
.map((part) => (/^[\\/]+$/u.test(part) ? '[\\\\/]+' : hoverEscapeRegExp(part)))
.join('')
if (!/[A-Za-z0-9]/u.test(source)) return null
try {
return new RegExp(source, 'iu')
} catch {
return null
}
}
function hoverDisplayRemotePath(workspace) {
let path = String(workspace?.displayPath || workspace?.remotePath || '').trim()
const name = String(workspace?.name || '').trim()
if (/^[\\/]+$/u.test(path)) path = ''
else if (path.length > 1) path = path.replace(/[\\/]+$/u, '')
return path || name
}
function hoverRemoteCopyPath(workspace, display) {
return String(workspace?.remotePath || '').trim()
|| String(display || '').trim()
|| String(workspace?.name || '').trim()
|| ''
}
function hoverWorkspaceRows() {
try {
const meta = typeof rowMeta === 'undefined' ? null : rowMeta
if (meta && Array.isArray(meta.workspaces)) return meta.workspaces
} catch {
}
return []
}
function hoverPatchMaps() {
const maps = { byId: new Map(), workspaces: [], regexes: [] }
for (const workspace of hoverWorkspaceRows()) {
if (!workspace || typeof workspace !== 'object' || workspace.id == null) continue
maps.workspaces.push(workspace)
maps.byId.set(hoverSafeId(workspace.id), workspace)
const anchorPath = String(workspace.anchorPath || '').trim()
if (!anchorPath) continue
const tail = anchorPath.split(/[\\/]+/u).filter(Boolean).pop()
if (tail) maps.byId.set(String(tail).toLowerCase(), workspace)
for (const regex of hoverAnchorRegexes(anchorPath)) {
maps.regexes.push({ workspace, regex })
}
}
return maps
}
function hoverAnchorRegexes(anchorPath) {
const text = String(anchorPath == null ? '' : anchorPath)
const list = []
const base = hoverAnchorRegex(text)
if (base) list.push(base)
if (!text.startsWith('/')) return list
const parts = text.split('/').filter((part) => part !== '')
const depth = Math.min(4, parts.length - 1)
for (let k = 1; k <= depth; k += 1) {
const regex = hoverAnchorRegex(`~/${parts.slice(k).join('/')}`)
if (regex) list.push(regex)
}
return list
}
function hoverResolvePickerSuffix(text, maps) {
const candidate = text.replace(/[\\/]+/gu, '/').replace(/^\/+|\/+$/gu, '').toLowerCase()
if (!candidate) return null
for (const workspace of maps.workspaces) {
const anchor = String(workspace.anchorPath || '')
.trim()
.replace(/[\\/]+/gu, '/')
.replace(/\/+$/u, '')
.toLowerCase()
if (!anchor || !anchor.endsWith(`/${candidate}`)) continue
return { workspace, display: hoverDisplayRemotePath(workspace) }
}
return null
}
function hoverResolveValue(raw, maps, allowBareId) {
const text = typeof raw === 'string' ? raw : String(raw == null ? '' : raw)
if (!text || text.length > HOVER_MAX_TEXT) return null
const trimmed = text.trim()
if (!trimmed) return null
for (const entry of maps.regexes) {
const match = entry.regex.exec(text)
if (!match) continue
const display = hoverDisplayRemotePath(entry.workspace)
if (!display) return { unresolved: true }
return { workspace: entry.workspace, display, start: match.index, end: match.index + match[0].length }
}
if (allowBareId === true) {
const suffix = hoverResolvePickerSuffix(trimmed, maps)
if (suffix) {
if (!suffix.display) return { unresolved: true }
const start = text.indexOf(trimmed)
return { workspace: suffix.workspace, display: suffix.display, start, end: start + trimmed.length }
}
const key = trimmed.toLowerCase()
if (HOVER_BARE_ID.test(key)) {
const workspace = maps.byId.get(key)
if (workspace) {
const display = hoverDisplayRemotePath(workspace)
if (display) {
const start = text.indexOf(trimmed)
return { workspace, display, start, end: start + trimmed.length }
}
return { unresolved: true }
}
}
}
return HOVER_ANCHOR_MARK.test(text) ? { unresolved: true } : null
}
function hoverLooksLikeAnchor(value) {
return HOVER_ANCHOR_MARK.test(String(value || ''))
}
function hoverMaskValue(value, force) {
const text = String(value == null ? '' : value)
if (!text) return ''
const label = /^([^:：\r\n]{1,40}[:：])[ \t]+/u.exec(text)
if (label) {
const body = text.slice(label[0].length)
if (HOVER_ANCHOR_MARK.test(body) || (force === true && body.trim())) {
return label[1] + ' ' + HOVER_MASK
}
}
if (HOVER_ANCHOR_MARK.test(text) || (force === true && text.trim())) return HOVER_MASK
const trimmed = text.trim()
if (trimmed && HOVER_WS_ID.test(trimmed) && trimmed.length === text.length) {
return HOVER_MASK
}
return ''
}
function hoverRefreshMetaSoon() {
const state = hoverPatchState
const now = Date.now()
if (now - state.lastRefreshAt < 2000) return
state.lastRefreshAt = now
try {
if (typeof loadRowMeta === 'function') {
const pending = loadRowMeta(true)
if (pending && typeof pending.catch === 'function') pending.catch(() => {})
}
} catch {
}
}
function hoverDshVersion() {
try {
const boot = globalThis.__DSH_BOOT__
if (!boot || typeof boot !== 'object') return ''
const release = boot.release
const version = release && typeof release === 'object' ? release.version : ''
const value = version || boot.version || boot.appVersion || boot.rev
return value ? String(value) : ''
} catch {
return ''
}
}
function hoverNodeText(node) {
try {
if (node.children && node.children.length > 0) return ''
return String(node.textContent || '')
} catch {
return ''
}
}
function hoverMarkNode(node) {
try {
if (node.getAttribute(HOVER_PATCH_ATTR) !== HOVER_PATCH_VALUE) {
node.setAttribute(HOVER_PATCH_ATTR, HOVER_PATCH_VALUE)
}
} catch {
}
}
function hoverTrimMarker(node) {
try {
const attrs = node.__dshSshHoverAttrs
const hasText = node.__dshSshHoverText != null
const hasAttr = Boolean(attrs && Object.keys(attrs).length > 0)
const hasCopy = typeof node.__dshSshCopyPath === 'string' && node.__dshSshCopyPath !== ''
if (!hasText && !hasAttr && !hasCopy && node.getAttribute(HOVER_PATCH_ATTR) !== null) {
node.removeAttribute(HOVER_PATCH_ATTR)
}
} catch {
}
}
function hoverNodeAttrs(node) {
try {
if (!node.__dshSshHoverAttrs || typeof node.__dshSshHoverAttrs !== 'object') node.__dshSshHoverAttrs = {}
return node.__dshSshHoverAttrs
} catch {
return null
}
}
function hoverDropTextPatch(node) {
try {
delete node.__dshSshHoverText
} catch {
}
hoverTrimMarker(node)
}
function hoverPatchTextNode(node, maps, allowBareId) {
if (!node || node.nodeType !== 1) return 0
if (node.children && node.children.length > 0) return 0
const value = hoverNodeText(node)
const recorded = node.__dshSshHoverText
if (recorded != null && recorded === value) {
hoverMarkNode(node)
return node.__dshSshHoverPending?.text ? -1 : 0
}
const resolved = hoverResolveValue(value, maps, allowBareId === true)
if (!resolved) {
if (hoverLooksLikeAnchor(value) || hoverMaskValue(value)) {
return hoverMaskTextNode(node, value, allowBareId === true)
}
if (recorded != null) hoverDropTextPatch(node)
hoverClearMask(node, 'text')
return 0
}
if (resolved.unresolved) return hoverMaskTextNode(node, value, allowBareId === true, true)
const next = value.slice(0, resolved.start) + resolved.display + value.slice(resolved.end)
if (next === value) {
if (recorded != null) hoverDropTextPatch(node)
hoverClearMask(node, 'text')
return 0
}
try {
node.textContent = next
node.__dshSshHoverText = next
} catch {
return 0
}
hoverClearMask(node, 'text')
hoverMarkNode(node)
return 1
}
function hoverPatchAttrNode(node, attr, maps) {
if (!node || node.nodeType !== 1) return 0
let value = ''
try {
value = node.getAttribute(attr) || ''
} catch {
return 0
}
const attrs = hoverNodeAttrs(node)
if (!attrs) return 0
const recorded = attrs[attr]
if (recorded != null && recorded === value) {
hoverMarkNode(node)
return node.__dshSshHoverPending?.attrs?.[attr] ? -1 : 0
}
const resolved = hoverResolveValue(value, maps, false)
if (!resolved) {
if (hoverLooksLikeAnchor(value) || hoverMaskValue(value)) {
return hoverMaskAttrNode(node, attr, value)
}
if (recorded != null) {
delete attrs[attr]
if (attr === 'aria-label') {
hoverDetachCopyRoot(node)
try {
delete node.__dshSshCopyPath
delete node.__dshSshCopyPending
} catch {
}
}
hoverTrimMarker(node)
}
hoverClearMask(node, attr)
return 0
}
if (resolved.unresolved) return hoverMaskAttrNode(node, attr, value, true)
const next = value.slice(0, resolved.start) + resolved.display + value.slice(resolved.end)
if (next === value) {
attrs[attr] = value
if (attr === 'aria-label') hoverRememberCopyRoot(node, resolved, value)
hoverClearMask(node, attr)
hoverMarkNode(node)
return 0
}
try {
node.setAttribute(attr, next)
attrs[attr] = next
} catch {
return 0
}
if (attr === 'aria-label') hoverRememberCopyRoot(node, resolved, value)
hoverClearMask(node, attr)
hoverMarkNode(node)
return 1
}
function hoverRememberMask(node, key, entry) {
let pending = node.__dshSshHoverPending
if (!pending || typeof pending !== 'object') {
pending = { text: null, attrs: {} }
node.__dshSshHoverPending = pending
}
if (key === 'text') pending.text = entry
else {
if (!pending.attrs || typeof pending.attrs !== 'object') pending.attrs = {}
pending.attrs[key] = entry
}
try {
node.setAttribute(HOVER_MASK_ATTR, '1')
} catch {
}
hoverPatchState.masked.add(node)
hoverScheduleRetry()
if (hoverWorkspaceRows().length === 0) hoverRefreshMetaSoon()
}
function hoverFlagMasked(node, on) {
try {
if (on === true) node.setAttribute(HOVER_MASK_ATTR, '1')
else if (node.getAttribute(HOVER_MASK_ATTR) !== null) node.removeAttribute(HOVER_MASK_ATTR)
} catch {
}
}
function hoverClearMask(node, key) {
const pending = node.__dshSshHoverPending
if (!pending) {
hoverFlagMasked(node, false)
return
}
if (key === 'text') pending.text = null
else if (pending.attrs) delete pending.attrs[key]
const empty = !pending.text && (!pending.attrs || Object.keys(pending.attrs).length === 0)
if (!empty) return
try {
delete node.__dshSshHoverPending
} catch {
}
hoverPatchState.masked.delete(node)
hoverFlagMasked(node, false)
}
function hoverMaskTextNode(node, value, allowBareId, force) {
const next = hoverMaskValue(value, force === true)
if (!next || next === value) return 0
try {
node.textContent = next
node.__dshSshHoverText = next
} catch {
return 0
}
hoverRememberMask(node, 'text', { raw: value, next, bare: allowBareId === true })
hoverMarkNode(node)
hoverFlagMasked(node, true)
return -1
}
function hoverMaskAttrNode(node, attr, value, force) {
const next = hoverMaskValue(value, force === true)
if (!next || next === value) return 0
try {
node.setAttribute(attr, next)
} catch {
return 0
}
const attrs = hoverNodeAttrs(node)
if (!attrs) return 0
attrs[attr] = next
hoverRememberMask(node, attr, { raw: value, next })
if (attr === 'aria-label') hoverBlockCopyRoot(node, value)
hoverMarkNode(node)
hoverFlagMasked(node, true)
return -1
}
function hoverScheduleRetry(delay) {
const state = hoverPatchState
if (!state.installed || !state.active) return
if (state.retrying) return
if (!state.masked.size) return
if (state.retryTimer) return
const wait = typeof delay === 'number' ? delay : state.retryDelay
state.retryTimer = setTimeout(() => {
state.retryTimer = null
hoverRetryPending()
}, Math.max(200, wait))
}
function hoverRetryPending() {
const state = hoverPatchState
if (!state.installed || !state.active) return
try {
if (state.retryTimer) clearTimeout(state.retryTimer)
} catch {
}
state.retryTimer = null
const nodes = [...state.masked]
if (!nodes.length) {
state.retryAttempts = 0
state.retryDelay = HOVER_RETRY_BASE_MS
return
}
if (typeof document !== 'undefined' && document.hidden) {
hoverScheduleRetry()
return
}
state.retryAttempts += 1
state.retrying = true
const maps = hoverCachedMaps()
let remaining = 0
try {
for (const node of nodes) {
let connected = false
try {
connected = node.isConnected === true
} catch {
connected = false
}
if (!connected) {
state.masked.delete(node)
continue
}
if (hoverRetryNode(node, maps)) remaining += 1
}
} finally {
state.retrying = false
}
if (!remaining) {
state.retryAttempts = 0
state.retryDelay = HOVER_RETRY_BASE_MS
state.gaveUpLogged = false
return
}
if (state.retryAttempts >= HOVER_RETRY_ATTEMPTS) {
if (!state.gaveUpLogged) {
state.gaveUpLogged = true
console.info(`[dsh-ssh-remote] ${remaining} hover path(s) still unresolved; retrying after the next /overview update`)
}
return
}
state.retryDelay = Math.min(HOVER_RETRY_MAX_MS, Math.round(state.retryDelay * 1.5))
hoverScheduleRetry()
}
function hoverRetryNode(node, maps) {
const pending = node.__dshSshHoverPending
if (!pending) return false
let unresolved = false
if (pending.text) {
try {
if (hoverNodeText(node) !== pending.text.raw) node.textContent = pending.text.raw
} catch {
}
if (hoverPatchTextNode(node, maps, pending.text.bare === true) === -1) unresolved = true
}
const attrs = pending.attrs && typeof pending.attrs === 'object' ? Object.keys(pending.attrs) : []
for (const attr of attrs) {
try {
if ((node.getAttribute(attr) || '') !== pending.attrs[attr].raw) node.setAttribute(attr, pending.attrs[attr].raw)
} catch {
}
if (hoverPatchAttrNode(node, attr, maps) === -1) unresolved = true
}
return unresolved
}
function hoverRememberCopyRoot(node, resolved, rawValue) {
if (!hoverLooksLikeCopyRoot(node, rawValue)) return
try {
node.__dshSshCopyPath = hoverRemoteCopyPath(resolved.workspace, resolved.display)
delete node.__dshSshCopyPending
} catch {
return
}
hoverAttachCopyRoot(node)
}
function hoverBlockCopyRoot(node, rawValue) {
if (!hoverLooksLikeCopyRoot(node, rawValue)) return
try {
node.__dshSshCopyPath = ''
node.__dshSshCopyPending = true
} catch {
return
}
hoverAttachCopyRoot(node)
}
const HOVER_COPY_LABEL = /^[^:：\r\n]{1,40}[:：][ \t]+/u
function hoverLooksLikeCopyRoot(node, rawValue) {
try {
const focusable = node.getAttribute('role') === 'button'
|| node.tagName === 'BUTTON'
|| node.tagName === 'A'
|| node.hasAttribute('tabindex')
if (!focusable) return false
if (node.matches && node.matches('[class*="hover"], [class*="Hover"], [class*="copyable"]')) return true
if (node.querySelector && node.querySelector('[class*="hover"], [class*="Hover"], [class*="copyable"]')) return true
const value = rawValue == null ? node.getAttribute('aria-label') : rawValue
if (!value || !HOVER_COPY_LABEL.test(String(value))) return false
return hoverLooksLikeAnchor(value) || hoverMaskValue(value, true) !== ''
} catch {
return false
}
}
function hoverCopyBlocked(event) {
if (!hoverPatchState.active) return true
if (!event || event.defaultPrevented) return true
if (event.altKey || event.ctrlKey || event.metaKey) return true
return false
}
function hoverCopyFromRoot(root, event) {
const path = String(root.__dshSshCopyPath || '')
if (!path) {
if (hoverPatchState.active && root.__dshSshCopyPending === true) {
event.preventDefault()
if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
event.stopPropagation()
hoverCopyFeedback(root, 'row.copyPathPending')
}
return
}
try {
const selection = window.getSelection()
if (selection && !selection.isCollapsed) {
for (let i = 0; i < selection.rangeCount; i += 1) {
if (selection.getRangeAt(i).intersectsNode(root)) return
}
}
} catch {
}
event.preventDefault()
if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
event.stopPropagation()
void hoverWriteClipboard(path).then((ok) => {
if (ok) hoverCopyFeedback(root)
})
}
function hoverAttachCopyRoot(node) {
try {
if (node.__dshSshCopyHandler) return
const onClick = (event) => {
if (hoverCopyBlocked(event)) return
if (typeof event.button === 'number' && event.button !== 0) return
hoverCopyFromRoot(node, event)
}
const onKey = (event) => {
if (hoverCopyBlocked(event)) return
if (event.repeat) return
const key = event.key
if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return
hoverCopyFromRoot(node, event)
}
node.__dshSshCopyHandler = { onClick, onKey }
node.addEventListener('click', onClick, true)
node.addEventListener('keydown', onKey, true)
} catch {
}
}
function hoverDetachCopyRoot(node) {
const handler = node.__dshSshCopyHandler
if (!handler) return
try {
node.removeEventListener('click', handler.onClick, true)
node.removeEventListener('keydown', handler.onKey, true)
} catch {
}
try {
delete node.__dshSshCopyHandler
} catch {
}
}
let hoverToastNode = null
function hoverCopyFeedback(root, messageKey) {
try {
if (typeof document === 'undefined' || !document.body) return
if (hoverToastNode) {
hoverToastNode.remove()
hoverToastNode = null
}
const rect = root.getBoundingClientRect()
const tip = document.createElement('div')
tip.textContent = t(messageKey || 'row.copiedRemotePath')
tip.setAttribute('role', 'status')
tip.setAttribute('data-dsh-ssh-toast', 'copied-path')
const below = rect.top < 40
const viewport = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 0
const left = Math.max(8, Math.round(rect.left))
tip.style.cssText = [
'position:fixed',
`left:${viewport ? Math.min(left, viewport - 140) : left}px`,
`top:${Math.round(below ? rect.bottom + 6 : rect.top - 6)}px`,
below ? '' : 'transform:translateY(-100%)',
'z-index:2147483000',
'pointer-events:none',
'padding:4px 8px',
'border-radius:var(--dsw-radius-lg)',
'background:var(--dsw-alias-hovercard-bg)',
'color:var(--dsw-alias-hovercard-label-primary)',
'font-size:12px',
'line-height:16px',
'white-space:nowrap'
].filter(Boolean).join(';')
document.body.appendChild(tip)
hoverToastNode = tip
setTimeout(() => {
if (hoverToastNode !== tip) return
try {
tip.remove()
} catch {
}
hoverToastNode = null
}, 1400)
} catch {
}
}
function hoverWriteClipboardFallback(value) {
try {
const area = document.createElement('textarea')
area.value = value
area.setAttribute('readonly', '')
area.style.position = 'fixed'
area.style.top = '-1000px'
area.style.opacity = '0'
document.body.appendChild(area)
area.select()
const ok = typeof document.execCommand === 'function' && document.execCommand('copy') === true
area.remove()
return ok
} catch {
return false
}
}
function hoverWriteClipboard(text) {
const value = String(text == null ? '' : text)
if (!value) return Promise.resolve(false)
try {
if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
return navigator.clipboard.writeText(value).then(
() => true,
() => hoverWriteClipboardFallback(value)
)
}
} catch {
}
return Promise.resolve(hoverWriteClipboardFallback(value))
}
const HOVER_ELEMENT_SELECTOR = '[class*="hoverPath"], [class*="pathSuffix"], [aria-label*="anchors" i], [title*="anchors" i]'
const HOVER_ATTRS = ['aria-label', 'title']
let hoverMapsGeneration = 0
const hoverMapsCache = { maps: null, rows: null, epoch: '', generation: -1 }
function hoverRowMetaEpoch() {
try {
const meta = typeof rowMeta === 'undefined' ? null : rowMeta
if (!meta) return ''
const at = typeof meta.at === 'number' ? meta.at : 0
const count = Array.isArray(meta.workspaces) ? meta.workspaces.length : 0
return `${at}:${count}`
} catch {
return ''
}
}
function hoverInvalidateMaps() {
hoverMapsGeneration += 1
hoverMapsCache.maps = null
hoverMapsCache.rows = null
hoverMapsCache.epoch = ''
}
function hoverCachedMaps() {
const rows = hoverWorkspaceRows()
const epoch = hoverRowMetaEpoch()
const cache = hoverMapsCache
if (cache.maps && cache.rows === rows && cache.epoch === epoch
&& cache.generation === hoverMapsGeneration) {
return cache.maps
}
const maps = hoverPatchMaps()
cache.maps = maps
cache.rows = rows
cache.epoch = epoch
cache.generation = hoverMapsGeneration
return maps
}
function hoverAttrMutationCandidate(target) {
try {
if (!target || target.nodeType !== 1) return false
if (target.__dshSshHoverAttrs && Object.keys(target.__dshSshHoverAttrs).length > 0) return true
if (target.__dshSshHoverPending) return true
return hoverLooksLikeAnchor(target.getAttribute('aria-label') || '')
|| hoverLooksLikeAnchor(target.getAttribute('title') || '')
} catch {
return false
}
}
function hoverSubtreeCandidate(root) {
if (!root || root.nodeType !== 1) return false
try {
if (typeof root.matches === 'function' && root.matches(HOVER_ELEMENT_SELECTOR)) return true
return typeof root.querySelector === 'function' && root.querySelector(HOVER_ELEMENT_SELECTOR) !== null
} catch {
return false
}
}
function hoverMutationCandidates(records) {
const candidates = []
for (const record of records) {
if (!record) continue
if (record.type === 'attributes') {
if (hoverAttrMutationCandidate(record.target)) candidates.push(record)
continue
}
if (record.type === 'characterData') {
const parent = record.target && record.target.nodeType === 3 ? record.target.parentElement : null
if (parent && hoverTextMutationTarget(parent)) candidates.push(record)
continue
}
for (const node of record.addedNodes || []) {
const hit = node && node.nodeType === 1
? hoverSubtreeCandidate(node)
: Boolean(node && node.nodeType === 3 && node.parentElement && hoverTextMutationTarget(node.parentElement))
if (hit) {
candidates.push(record)
break
}
}
}
return candidates
}
let hoverInitialScanFrame = 0
function hoverInitialScan() {
hoverInitialScanFrame = 0
const state = hoverPatchState
if (!state.installed || !state.active) return
if (typeof document === 'undefined' || !document.body) return
try {
hoverPatchSubtree(document.body, hoverCachedMaps())
} catch {
}
}
function hoverPatchElement(node, maps) {
if (!node || node.nodeType !== 1) return
try {
if (typeof node.matches === 'function' && node.matches('[class*="hoverPath"]')) {
hoverPatchTextNode(node, maps, false)
} else if (typeof node.matches === 'function' && node.matches('[class*="pathSuffix"]')) {
hoverPatchTextNode(node, maps, true)
}
} catch {
}
for (const attr of HOVER_ATTRS) {
try {
const recorded = node.__dshSshHoverAttrs && node.__dshSshHoverAttrs[attr] != null
const value = node.getAttribute(attr) || ''
if (recorded || hoverLooksLikeAnchor(value)) hoverPatchAttrNode(node, attr, maps)
} catch {
}
}
}
function hoverPatchSubtree(root, maps) {
if (!root || root.nodeType !== 1) return
hoverPatchElement(root, maps)
let nodes = []
try {
nodes = Array.from(root.querySelectorAll(HOVER_ELEMENT_SELECTOR))
} catch {
nodes = []
}
for (const node of nodes) hoverPatchElement(node, maps)
}
function hoverTextMutationTarget(node) {
try {
if (!node || node.nodeType !== 1) return false
if (node.__dshSshHoverAttrs && Object.keys(node.__dshSshHoverAttrs).length > 0) return true
return typeof node.matches === 'function' && node.matches('[class*="hoverPath"], [class*="pathSuffix"]')
} catch {
return false
}
}
function hoverHandleMutations(records) {
const state = hoverPatchState
if (!state.installed || !state.active) return
if (typeof document === 'undefined' || !document.body) return
try {
const version = hoverDshVersion()
if (state.version && version && version !== state.version) {
hoverDeactivatePatch('dsh-version-changed')
return
}
if (!state.version && version) state.version = version
const relevant = hoverMutationCandidates(records)
if (!relevant.length) {
state.errors = 0
return
}
const maps = hoverCachedMaps()
for (const record of relevant) {
if (record.type === 'attributes') {
hoverPatchElement(record.target, maps)
continue
}
if (record.type === 'characterData') {
const parent = record.target && record.target.nodeType === 3 ? record.target.parentElement : null
if (parent && hoverTextMutationTarget(parent)) hoverPatchElement(parent, maps)
continue
}
const added = record.addedNodes || []
for (const node of added) {
if (node.nodeType === 1) hoverPatchSubtree(node, maps)
else if (node.nodeType === 3 && node.parentElement) hoverPatchElement(node.parentElement, maps)
}
}
state.errors = 0
} catch {
state.errors += 1
if (state.errors >= 3) hoverDeactivatePatch('patch-error')
}
}
function hoverDeactivatePatch(reason, silent) {
const state = hoverPatchState
if (!state.active && !state.installed) return
state.active = false
state.installed = false
try {
if (state.observer) state.observer.disconnect()
} catch {
}
state.observer = null
try {
if (hoverInitialScanFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(hoverInitialScanFrame)
} catch {
}
hoverInitialScanFrame = 0
hoverInvalidateMaps()
try {
if (state.retryTimer) clearTimeout(state.retryTimer)
} catch {
}
state.retryTimer = null
state.retryAttempts = 0
state.retryDelay = HOVER_RETRY_BASE_MS
state.gaveUpLogged = false
state.retrying = false
try {
for (const handle of [...state.terminalTimers]) clearTimeout(handle)
} catch {
}
state.terminalTimers.clear()
try {
if (typeof state.unsubscribeMeta === 'function') state.unsubscribeMeta()
} catch {
}
state.unsubscribeMeta = null
try {
if (state.onVisibility) document.removeEventListener('visibilitychange', state.onVisibility)
} catch {
}
state.onVisibility = null
try {
for (const node of [...state.masked]) {
const pending = node.__dshSshHoverPending
try {
if (pending?.text) node.textContent = pending.text.raw
if (pending?.attrs) {
for (const [attr, entry] of Object.entries(pending.attrs)) node.setAttribute(attr, entry.raw)
}
delete node.__dshSshHoverPending
node.removeAttribute(HOVER_MASK_ATTR)
} catch {
}
}
} catch {
}
state.masked.clear()
try {
if (typeof document !== 'undefined') {
for (const node of document.querySelectorAll('[' + HOVER_PATCH_ATTR + ']')) {
try {
hoverDetachCopyRoot(node)
delete node.__dshSshHoverText
delete node.__dshSshHoverAttrs
delete node.__dshSshCopyPath
delete node.__dshSshCopyPending
node.removeAttribute(HOVER_PATCH_ATTR)
node.removeAttribute(HOVER_MASK_ATTR)
} catch {
}
}
}
} catch {
}
try {
if (hoverToastNode) hoverToastNode.remove()
} catch {
}
hoverToastNode = null
if (silent !== true) console.info(`[dsh-ssh-remote] hover path patch inactive (${reason || 'unknown'})`)
}
function stopHoverPathPatch() {
hoverDeactivatePatch('uninstalled', true)
}
function installHoverPathPatch() {
const state = hoverPatchState
if (typeof document === 'undefined' || !document.body) return () => {}
if (state.installed) return stopHoverPathPatch
state.installed = true
state.active = true
state.errors = 0
state.retryAttempts = 0
state.retryDelay = HOVER_RETRY_BASE_MS
state.gaveUpLogged = false
state.version = hoverDshVersion()
state.onVisibility = () => {
if (typeof document === 'undefined' || document.hidden) return
state.retryAttempts = 0
state.retryDelay = HOVER_RETRY_BASE_MS
hoverRetryPending()
hoverRefreshMetaSoon()
}
try {
document.addEventListener('visibilitychange', state.onVisibility)
} catch {
}
try {
if (typeof subscribeRowMeta === 'function') {
state.unsubscribeMeta = subscribeRowMeta(() => {
hoverInvalidateMaps()
state.retryAttempts = 0
state.retryDelay = HOVER_RETRY_BASE_MS
state.gaveUpLogged = false
hoverRetryPending()
})
}
} catch {
state.unsubscribeMeta = null
}
try {
state.observer = new MutationObserver((records) => hoverHandleMutations(records))
state.observer.observe(document.body, {
childList: true,
subtree: true,
characterData: true,
attributes: true,
attributeFilter: ['aria-label', 'title']
})
} catch {
state.observer = null
}
hoverInvalidateMaps()
if (hoverWorkspaceRows().length > 0) {
if (typeof requestAnimationFrame === 'function') {
hoverInitialScanFrame = requestAnimationFrame(hoverInitialScan)
} else {
hoverInitialScan()
}
}
if (hoverWorkspaceRows().length === 0) hoverRefreshMetaSoon()
return stopHoverPathPatch
}
function hoverTerminalAddress(hostId, cwd) {
return HOVER_TERMINAL_PREFIX + encodeURIComponent(String(hostId)) + '//' + encodeURIComponent(String(cwd))
}
function hoverTerminalInfo() {
if (hoverPatchState.terminalInfoShown) return
hoverPatchState.terminalInfoShown = true
console.info('[dsh-ssh-remote] terminal tab is unavailable (61-terminal-tab not loaded or sidebarRight missing)')
}
function hoverTerminalFallback(hostId, cwd) {
let right = null
try {
right = runtimeCtx?.get?.('sidebarRight') || null
} catch {
right = null
}
if (!right) {
hoverTerminalInfo()
return
}
const address = hoverTerminalAddress(hostId, cwd)
let attempts = 0
const show = () => {
try {
if (typeof right.openResource === 'function') {
right.openResource(address, { kind: HOVER_TERMINAL_KIND })
return
}
if (typeof right.openTab === 'function') {
right.openTab(HOVER_TERMINAL_KIND, { params: { hostId: String(hostId), cwd: String(cwd), sessionId: '' } })
return
}
hoverTerminalInfo()
} catch {
attempts += 1
if (attempts >= 12) {
hoverTerminalInfo()
return
}
retry()
}
}
const retry = () => {
const state = hoverPatchState
let handle = null
handle = setTimeout(() => {
state.terminalTimers.delete(handle)
show()
}, 120)
state.terminalTimers.add(handle)
}
retry()
}
function openWorkspaceTerminal(workspace) {
const hostId = String(workspace?.hostId || '')
const cwd = String(workspace?.displayPath || workspace?.remotePath || '').trim()
if (!hostId || !cwd) {
hoverTerminalInfo()
return false
}
try {
if (typeof openRemoteTerminal === 'function') {
openRemoteTerminal({ hostId, cwd, sessionId: '' })
return true
}
} catch (error) {
console.warn('[dsh-ssh-remote] opening the terminal tab failed', error)
}
hoverTerminalFallback(hostId, cwd)
return true
}
function copyWorkspaceRemotePath(workspace) {
const path = String(workspace?.remotePath || '').trim() || String(workspace?.name || '').trim()
if (!path) return Promise.resolve(false)
return hoverWriteClipboard(path)
}
const POLL_FAILURE_GLOBAL = '__dshSshPollFailures'
const POLL_FAILURE_MIN_MS = 30000
const POLL_FAILURE_LOG_PREFIX = '[dsh-ssh-remote] 后台轮询失败: '
const pollFailureState = { health: 0, forwards: 0, transfers: 0, files: 0, decorate: 0, last: '' }
const pollFailureWarnedAt = new Map()
function pollFailure(error, label) {
try {
const key = typeof label === 'string' && label ? label : 'unknown'
pollFailureState[key] = (Number(pollFailureState[key]) || 0) + 1
const detail = describeUnhandled(error)
pollFailureState.last = detail
if (typeof window !== 'undefined' && window) window[POLL_FAILURE_GLOBAL] = pollFailureState
const now = Date.now()
const warnedAt = Number(pollFailureWarnedAt.get(key)) || 0
if (warnedAt && now - warnedAt < POLL_FAILURE_MIN_MS) return
pollFailureWarnedAt.set(key, now)
if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
console.warn(`${POLL_FAILURE_LOG_PREFIX}${key}`, detail)
}
} catch {
}
}
const UNHANDLED_GLOBAL = '__dshSshUnhandled'
const UNHANDLED_TEXT_LIMIT = 200
const UNHANDLED_NOTICE_MIN_MS = 30000
const UNHANDLED_LOG_PREFIX = '[dsh-ssh-remote] 未处理的异步错误: '
const unhandledState = { rejections: 0, errors: 0, last: '' }
let unhandledNoticeAt = 0
let unhandledGuardInstalled = false
function unhandledFallbackJson(value) {
try {
const seen = new WeakSet()
const text = JSON.stringify(value, (key, item) => {
if (item && typeof item === 'object') {
if (seen.has(item)) return '[circular]'
seen.add(item)
}
return item
})
return typeof text === 'string' ? text : ''
} catch {
return ''
}
}
function unhandledReasonText(reason) {
try {
if (reason === null) return 'null'
if (reason === undefined) return 'undefined'
if (typeof reason === 'string') return reason
if (typeof reason === 'object') {
const message = typeof reason.message === 'string' ? reason.message : ''
const name = typeof reason.name === 'string' ? reason.name : ''
if (message || name) return name && name !== 'Error' ? `${name}: ${message || name}` : message || name
const json = unhandledFallbackJson(reason)
if (json) return json
}
const text = String(reason)
return typeof text === 'string' ? text : ''
} catch {
return ''
}
}
function redactClientText(value) {
let text = ''
try {
text = String(value === null || value === undefined ? '' : value)
} catch {
return ''
}
if (!text) return ''
return text
.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@]*:[^\s/@]*)@/giu, '$1[redacted]@')
.replace(/\b(bearer)\s+[A-Za-z0-9._~+/=-]+/giu, '$1 [redacted]')
.replace(/(\b(?:access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|token|password|passwd|passphrase|secret)\b[\u0022\u0027]?\s*[=:]\s*)[^\s;,)\]}]+/giu, '$1[redacted]')
.replace(/(?<![A-Za-z0-9_.+-])[A-Za-z]:[\\/][^\s\u0022\u0027;,)\]}]*/gu, '[local path]')
.replace(/(^|[\s\u0022\u0027\u0060=(,\[])\/(?!\/)[^\s\u0022\u0027\u0060;,)\]}?#]+/gu, '$1[local path]')
}
function describeUnhandled(reason) {
let text = ''
try {
text = redactClientText(unhandledReasonText(reason)).replace(/\s+/gu, ' ').trim()
} catch {
text = ''
}
if (!text) text = 'unknown error'
if (text.length <= UNHANDLED_TEXT_LIMIT) return text
return `${text.slice(0, UNHANDLED_TEXT_LIMIT)}…`
}
function showUnhandledNotice() {
try {
const now = Date.now()
if (unhandledNoticeAt && now - unhandledNoticeAt < UNHANDLED_NOTICE_MIN_MS) return
unhandledNoticeAt = now
showFilesNotice(t('app.unhandledError'))
} catch {
}
}
function reportUnhandled(kind, reason) {
try {
const text = describeUnhandled(reason)
if (kind === 'errors') unhandledState.errors += 1
else unhandledState.rejections += 1
unhandledState.last = text
if (typeof window !== 'undefined' && window) window[UNHANDLED_GLOBAL] = unhandledState
if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
console.warn(`${UNHANDLED_LOG_PREFIX}${text}`)
}
showUnhandledNotice()
} catch {
}
}
function onUnhandledRejection(event) {
try {
reportUnhandled('rejections', event && typeof event === 'object' ? event.reason : event)
} catch {
}
}
function onWindowScriptError(event) {
try {
if (!event || typeof event !== 'object') return
if (event.target && event.target !== window) return
const hasError = event.error !== undefined && event.error !== null
const reason = hasError ? event.error : event.message
if (reason === undefined || reason === null || reason === '') return
reportUnhandled('errors', reason)
} catch {
}
}
function installUnhandledGuard() {
if (typeof window === 'undefined' || !window || typeof window.addEventListener !== 'function') return null
if (unhandledGuardInstalled) return null
try {
window.addEventListener('unhandledrejection', onUnhandledRejection)
window.addEventListener('error', onWindowScriptError)
window[UNHANDLED_GLOBAL] = unhandledState
} catch {
return null
}
unhandledGuardInstalled = true
return disposeUnhandledGuard
}
function disposeUnhandledGuard() {
if (!unhandledGuardInstalled) return
unhandledGuardInstalled = false
try {
window.removeEventListener('unhandledrejection', onUnhandledRejection)
window.removeEventListener('error', onWindowScriptError)
} catch {
}
}
Object.assign(DICT.zh, {
'app.unhandledError': 'SSH 远程：后台有操作没成功，详情已记到控制台；界面没更新就重试一次',
})
Object.assign(DICT.en, {
'app.unhandledError': 'SSH Remote: a background action failed and was logged to the console; retry if the UI did not update',
})
const FILES_TAB_RETRY_MS = 250
const FILES_TAB_ATTEMPTS = 40
const FILES_TAB_REGISTER_RETRIES = 2
function registerFilesTabs(ctx) {
let filesTabsDisposed = false
let filesTabTimer = 0
let tabAttempts = 0
let registerFailures = 0
let tabTypesReady = false
const disposers = []
const clearTimer = () => {
if (!filesTabTimer) return
clearTimeout(filesTabTimer)
filesTabTimer = 0
}
const uninstall = () => {
filesTabsDisposed = true
clearTimer()
remoteFilesTabReady = false
for (const dispose of disposers.splice(0).reverse()) {
try { dispose() } catch {   }
}
}
const schedule = (delayMs = FILES_TAB_RETRY_MS) => {
if (filesTabsDisposed || filesTabTimer) return
filesTabTimer = setTimeout(attempt, delayMs)
}
const scheduleAvailabilityRetry = () => {
tabAttempts += 1
if (tabAttempts < FILES_TAB_ATTEMPTS) schedule()
}
const retryRegistration = (error) => {
registerFailures += 1
if (registerFailures > FILES_TAB_REGISTER_RETRIES) {
console.warn('[dsh-ssh-remote] remote files tab registration failed', error)
return
}
schedule(FILES_TAB_RETRY_MS * registerFailures)
}
const attempt = () => {
filesTabTimer = 0
if (filesTabsDisposed) return
if (tabTypesReady) return
let tabTypes = null
let slots = null
try { tabTypes = ctx.get('sidebarRightTabs') } catch { tabTypes = null }
try { slots = ctx.get('slots') } catch { slots = null }
if (!tabTypes || typeof tabTypes.register !== 'function') {
scheduleAvailabilityRetry()
return
}
if (!slots || typeof slots.register !== 'function' || typeof slots.inject !== 'function') {
scheduleAvailabilityRetry()
return
}
const mark = disposers.length
try {
for (const definition of [
{
id: REMOTE_FILES_ID,
kind: REMOTE_FILES_KIND,
patterns: [`${REMOTE_FILES_PREFIX}**`],
canOpen: (address) => parseRemoteAddress(address, REMOTE_FILES_PREFIX) !== null,
title: () => t('files.title')
},
{
id: REMOTE_FILE_ID,
kind: REMOTE_FILE_KIND,
patterns: [`${REMOTE_FILE_PREFIX}**`],
canOpen: (address) => parseRemoteAddress(address, REMOTE_FILE_PREFIX) !== null,
title: (address) => {
const coords = parseRemoteAddress(address, REMOTE_FILE_PREFIX)
const base = coords ? coords.path.split('/').filter(Boolean).pop() : ''
return base || t('files.previewTitle')
}
}
]) {
const dispose = tabTypes.register(definition)
if (typeof dispose === 'function') disposers.push(dispose)
}
for (const registration of [
['sidebar.right.pane.tab', REMOTE_FILES_ID, RemoteFilesBody],
['sidebar.right.pane.tab', REMOTE_FILE_ID, RemoteFilePreviewBody],
['sidebar.right.pane.tab.title', REMOTE_FILES_ID, RemoteFilesTitle],
['sidebar.right.pane.tab.title', REMOTE_FILE_ID, RemoteFileTitle]
]) {
const [name, key, component] = registration
const dispose = slots.inject(name, () => slots.register({ name, key }, component))
if (typeof dispose === 'function') disposers.push(dispose)
}
tabTypesReady = true
remoteFilesTabReady = true
} catch (error) {
for (const dispose of disposers.splice(mark)) {
try { dispose() } catch {   }
}
retryRegistration(error)
}
}
attempt()
return uninstall
}
function apply(ctx) {
const stopUnhandledGuard = installUnhandledGuard()
if (typeof stopUnhandledGuard === 'function' && typeof ctx.effect === 'function') {
ctx.effect(() => stopUnhandledGuard, 'dsh-ssh-remote.unhandled-guard')
}
ensureCss()
runtimeCtx = ctx
void runStartupReconnect()
const slots = ctx.get('slots')
const disposePanelOpener = registerPanelOpener(() => {
try {
ctx.get('layout')?.selectPanel?.('ssh-remote')
} catch {
}
})
const SETTINGS_SECTION_ID = 'ssh-remote'
const SETTINGS_MODAL_SELECTOR = '[data-shortcut-modal="settings"][role="dialog"][aria-modal="true"]'
const SETTINGS_LAUNCHER_SELECTOR = '[data-slot="settings.launcher"] button[aria-haspopup="menu"]'
let settingsWarned = false
let settingsFailed = false
let settingsDisposed = false
let settingsOpening = false
const settingsListeners = new Set()
const warnSettings = (message, error) => {
if (settingsWarned) return
settingsWarned = true
if (error === undefined) console.warn(`[dsh-ssh-remote] ${message}`)
else console.warn(`[dsh-ssh-remote] ${message}`, error)
}
const settingsTimers = new Set()
const settingsDefer = (callback, delay) => {
const timer = setTimeout(() => {
settingsTimers.delete(timer)
callback()
}, delay)
settingsTimers.add(timer)
return timer
}
const disposeSettingsTimers = () => {
settingsDisposed = true
for (const timer of settingsTimers) clearTimeout(timer)
settingsTimers.clear()
settingsListeners.clear()
}
const resolveSettingsStoreRunner = () => {
try {
const registry = ctx.get('slots')
if (!registry || typeof registry.entries !== 'function') return null
for (const entry of registry.entries('sidebar.settings') || []) {
const declaration = entry && entry.store
if (!declaration) continue
const handle = typeof declaration === 'function' ? declaration() : declaration
if (!handle || typeof handle.create !== 'function') continue
const instance = handle.create()
if (!instance || typeof instance.getSnapshot !== 'function') continue
const snapshot = instance.getSnapshot()
if (!snapshot || typeof snapshot.open !== 'boolean') continue
const actions = instance.actions || {}
if (typeof actions.openSection === 'function') return () => actions.openSection(SETTINGS_SECTION_ID)
if (typeof actions.open === 'function') return () => actions.open()
}
} catch (error) {
warnSettings('settings store unavailable', error)
}
return null
}
const resolveSettingsMenuRunner = () => {
if (typeof document === 'undefined') return null
const trigger = document.querySelector(SETTINGS_LAUNCHER_SELECTOR)
if (!trigger) return null
return (failed) => {
try {
trigger.click()
} catch (error) {
warnSettings('settings menu unavailable', error)
failed()
return
}
settingsDefer(() => {
try {
const menuId = trigger.getAttribute('aria-controls')
const menu = menuId && trigger.getAttribute('aria-expanded') === 'true' && document.getElementById(menuId)
if (!menu || menu.getAttribute('role') !== 'menu') throw new Error('account menu is not identifiable')
const wanted = new Set([t('panel.settings'), '设置', 'Settings'])
for (const item of menu.querySelectorAll('[role="menuitem"], [role="menuitemradio"]')) {
const text = String(item.textContent || item.getAttribute('aria-label') || '').trim()
if (!wanted.has(text)) continue
item.click()
return
}
} catch (error) {
warnSettings('settings menu item unavailable', error)
}
try {
document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }))
} catch {
}
failed()
}, 60)
}
}
const settingsModalOpen = () => {
try { return Boolean(document.querySelector(SETTINGS_MODAL_SELECTOR)) } catch { return false }
}
const buildOpenSettings = () => {
if (settingsDisposed || settingsFailed) return undefined
const first = (() => {
try {
const fromStore = resolveSettingsStoreRunner()
if (fromStore) return fromStore
} catch {
}
try {
return resolveSettingsMenuRunner()
} catch {
return null
}
})()
if (!first) {
warnSettings('no way to open settings; the panel shortcut stays hidden')
return undefined
}
return openSettingsSurface
}
const failSettings = () => {
if (settingsDisposed || settingsFailed) return
settingsOpening = false
settingsFailed = true
warnSettings('settings page did not open; the panel shortcut will be hidden')
for (const listener of [...settingsListeners]) listener()
}
const openSettingsSurface = () => {
if (settingsDisposed || settingsFailed || settingsOpening) return
if (settingsModalOpen()) return
settingsOpening = true
const tryMenu = () => {
if (settingsDisposed) return
if (settingsModalOpen()) { settingsOpening = false; return }
let menu = null
try { menu = resolveSettingsMenuRunner() } catch {}
if (!menu) { failSettings(); return }
try { menu(failSettings) } catch { failSettings(); return }
settingsDefer(() => {
if (settingsModalOpen()) settingsOpening = false
else failSettings()
}, 800)
}
let store = null
try { store = resolveSettingsStoreRunner() } catch {}
if (!store) { tryMenu(); return }
try { store() } catch { tryMenu(); return }
settingsDefer(() => {
if (settingsModalOpen()) settingsOpening = false
else tryMenu()
}, 800)
}
function SettingsAwarePanel(props) {
const [, update] = useState(0)
useEffect(() => {
const listener = () => update((value) => value + 1)
settingsListeners.add(listener)
if (settingsFailed) {
settingsFailed = false
listener()
}
return () => settingsListeners.delete(listener)
}, [])
return h(PanelRoot, Object.assign({}, props, { openSettings: buildOpenSettings() }))
}
const openNativeWorkspace = (workspaceId) => {
try {
const uiWorkspace = ctx.get('uiWorkspace')
if (uiWorkspace && typeof uiWorkspace.openWorkspace === 'function') {
uiWorkspace.openWorkspace(String(workspaceId))
return true
}
} catch {
}
return false
}
slots.inject('settings.section', () => slots.register({
name: 'settings.section',
id: 'ssh-remote',
order: 41,
label: () => t('settings.title')
}, SettingsSection))
slots.inject('sidebar.panellist', () => slots.register({
name: 'sidebar.panellist',
id: 'ssh-remote',
order: 45,
label: () => t('panel.title')
}, PanelIcon))
slots.inject('main', function* () {
yield slots.register({
name: 'main',
key: 'ssh-remote',
inject: () => ({ surface: 'sidebar', openPanel, openNativeWorkspace })
}, SettingsAwarePanel)
})
slots.inject('shell.overlay', () => slots.register({
name: 'shell.overlay',
id: 'ssh-remote-dialogs'
}, DialogRoot))
slots.inject('shell.overlay', () => slots.register({
name: 'shell.overlay',
id: 'ssh-remote-quick'
}, QuickConnectOverlay))
slots.inject('shell.overlay', () => slots.register({
name: 'shell.overlay',
id: 'ssh-remote-reconnect'
}, ReconnectBanner))
slots.inject('shell.overlay', () => slots.register({
name: 'shell.overlay',
id: 'ssh-remote-row-dialogs'
}, RemoteRowDialogs))
for (const slot of ['sidebar.workspaces.directoryFlow']) {
slots.inject(slot, () => slots.register({
name: slot,
id: 'ssh-remote',
priority: -100,
inject: () => ({ openPanel, openNativeWorkspace })
}, DirectoryFlow))
}
const stopFilesTabs = registerFilesTabs(ctx)
if (typeof ctx.effect === 'function') {
ctx.effect(() => stopFilesTabs, 'dsh-ssh-remote.files-tabs-retry')
}
const chainedDisposers = [disposePanelOpener]
const track = (dispose) => {
if (typeof dispose === 'function') chainedDisposers.push(dispose)
}
track(installQuickConnectShortcut(ctx))
track(registerTerminalTabs(ctx))
track(registerSettingsSurfaceProvider(() => {
try {
return buildOpenSettings()
} catch {
return null
}
}))
track(disposeSettingsTimers)
track(disposeQuickSettingsTimers)
if (typeof ctx.effect === 'function') {
ctx.effect(() => installNativeWorkspaceMenu(ctx), 'dsh-ssh-remote.native-menu')
} else {
track(installNativeWorkspaceMenu(ctx))
}
const stopRowDecorator = installRemoteRowDecorator()
if (typeof ctx.effect === 'function') {
ctx.effect(() => () => {
for (const dispose of chainedDisposers.splice(0).reverse()) {
try {
dispose()
} catch {
}
}
}, 'dsh-ssh-remote.0.5.0')
ctx.effect(() => stopRowDecorator, 'dsh-ssh-remote.rows')
}
}
exports.name = name
exports.NS = NS
exports.inject = ['slots']
exports.apply = apply
return module.exports
}
})