// AUTO-GENERATED from lib/remote/units.js by scripts/vendor-packages.mjs - do not edit by hand.
// Remote side deployment units: systemd unit text and start/stop shell scripts.
//
// Moved verbatim out of lib/remote.js; used by the deploy and service methods.

import { q, singleLine } from '../util.js'

// SEC-02：systemd 按行解析 unit，shell 按行解析脚本；workspace 名/远端路径/SSH
// 用户名里只要有一处换行（或 CR/控制字符），就会多出一条指令（root 远端 =
// 任意 unit 指令执行）。输入边界（lib/targets.js、创建/改名路由）会拒绝这类值，
// 这里在生成边界再做一次单行化：把控制字符换成空格并限长，保证产出的文件
// 行数只由我们自己的模板决定。systemd 的 C 风格转义仍照旧处理空格/`%`/反斜杠。
const UNIT_LINE_MAX = 4096

/** 单行化一个进入 unit 的值；限长避免超长行。 */
function unitLine(value, max = 256) {
  return singleLine(value, { max })
}

/** ExecStart= 里的一个参数：单行化 + systemd 双引号转义。 */
function unitCmd(value) {
  const text = unitLine(value, UNIT_LINE_MAX)
  return `"${text.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"`
}

/** 端口只保留数字，防止非数字文本进入执行行。 */
function unitPort(value) {
  return String(value ?? '').replace(/[^0-9]/gu, '') || '0'
}

/** User= 只取一个单词：空白在 systemd 里是分隔符，清掉后不可能多出字段。 */
function unitUser(value) {
  return unitLine(value, 64).replace(/\s+/gu, '')
}

function unitEnv(workspace) {
  const env = (name, value) => `Environment=${q(`${name}=${unitLine(value, UNIT_LINE_MAX)}`)}`
  return [
    env('HOME', workspace.home),
    env('DSH_HOME', workspace.dshHome),
    env('DSH_SSH_REMOTE_WORKSPACE', workspace.id),
    env('PATH', `${unitLine(workspace.nodeDir, UNIT_LINE_MAX)}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`)
  ].join('\n')
}

function unitPath(value) {
  // WorkingDirectory= 把值当字面量（引号不会被剥掉），所以空格/百分号用
  // systemd 的 C 风格转义，不靠引号。
  return unitLine(value, UNIT_LINE_MAX).replace(/\\/gu, '\\\\').replace(/ /gu, '\\x20').replace(/%/gu, '%%')
}

export function unitContent(workspace, { userUnit }) {
  const exec = `${unitCmd(workspace.nodeBin)} ${unitCmd(workspace.dshBin)} --profile web --no-open --port ${unitPort(workspace.port)}`
  return [
    '[Unit]',
    `Description=DSH SSH remote workspace ${unitLine(workspace.name, 128)} (${unitLine(workspace.id, 64)})`,
    'After=network-online.target',
    'Wants=network-online.target',
    '',
    '[Service]',
    'Type=simple',
    ...(userUnit ? [] : [`User=${unitUser(workspace.username)}`]),
    `WorkingDirectory=${unitPath(workspace.remotePath)}`,
    unitEnv(workspace),
    `ExecStart=${exec}`,
    'Restart=always',
    'RestartSec=3',
    'KillMode=mixed',
    'TimeoutStopSec=20',
    // Journal, not a file: SELinux on RHEL-family hosts denies init_t writing
    // into a user home, which makes append: log targets fail with 209/STDOUT.
    'StandardOutput=journal',
    'StandardError=journal',
    `SyslogIdentifier=${unitLine(workspace.unit, 128)}`,
    '',
    '[Install]',
    `WantedBy=${userUnit ? 'default.target' : 'multi-user.target'}`,
    ''
  ].join('\n')
}

export function startScript(workspace) {
  const line = (value) => unitLine(value, UNIT_LINE_MAX)
  return [
    '#!/bin/sh',
    'set -eu',
    `export HOME=${q(line(workspace.home))}`,
    `export DSH_HOME=${q(line(workspace.dshHome))}`,
    `export DSH_SSH_REMOTE_WORKSPACE=${q(line(workspace.id))}`,
    `export PATH=${q(`${line(workspace.nodeDir)}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`)}`,
    `echo $$ > ${q(line(workspace.pidFile))}`,
    `cd ${q(line(workspace.remotePath))}`,
    `exec ${q(line(workspace.nodeBin))} ${q(line(workspace.dshBin))} --profile web --no-open --port ${unitPort(workspace.port)}`,
    ''
  ].join('\n')
}

export function stopScript(workspace) {
  return [
    '#!/bin/sh',
    'set -u',
    `pidfile=${q(unitLine(workspace.pidFile, UNIT_LINE_MAX))}`,
    'if [ -f "$pidfile" ]; then',
    '  pid=$(cat "$pidfile" 2>/dev/null || true)',
    '  if [ -n "${pid:-}" ]; then',
    '    kill -TERM "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true',
    '    i=0',
    '    while [ $i -lt 30 ]; do',
    '      kill -0 "$pid" 2>/dev/null || break',
    '      i=$((i + 1))',
    '      sleep 0.5',
    '    done',
    '    kill -0 "$pid" 2>/dev/null && { kill -KILL "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true; }',
    '  fi',
    'fi',
    'rm -f "$pidfile"',
    ''
  ].join('\n')
}
