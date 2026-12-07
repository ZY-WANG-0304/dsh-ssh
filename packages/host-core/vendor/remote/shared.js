// AUTO-GENERATED from lib/remote/shared.js by scripts/vendor-packages.mjs - do not edit by hand.
// RemoteManager helpers: timeouts, local command runners, download and HTTP probe.
//
// Moved verbatim out of lib/remote.js; shared by the other lib/remote/*.js files.

import { open, readdir, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { firstLine, hasControlChars, q, singleLine, tailLines } from '../util.js'

export const DEFAULT_HTTP_TIMEOUT_MS = 120000
export const INSTALL_TIMEOUT_MS = 20 * 60 * 1000
export const PROBE_INTERVAL_MS = 2000

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// SEC-01：Windows 上 npm/tar 是 `.cmd` shim，绕不开一层 cmd.exe。旧写法
// `execFile(..., { shell: true })` 把 argv 用空格直接拼起来，来自用户输入的一个
// 参数（如校验过的 npm 镜像 URL）就能再起一条命令：
//   --registry https://x & echo INJECTED
// 所以命令行在这里自己拼：逐参数按 cmd 规则加引号、整行原样交给 cmd，shell 选项
// 不再接触原始参数。
const CMD_SAFE_TOKEN = /^[A-Za-z0-9@._:/\\=+-]+$/u

/**
 * 按 `cmd.exe /c`（以及其后的 MS C 运行时 argv 解析）的规则给一个参数加引号。
 * 控制字符直接抛错：换行是引号救不回来的命令分隔符。
 */
export function quoteCmdArg(value) {
  const text = String(value ?? '')
  if (hasControlChars(text)) throw new Error('本地命令参数包含换行或控制字符，已拒绝执行')
  if (text === '') return '""'
  if (CMD_SAFE_TOKEN.test(text)) return text
  // 反斜杠只在引号前和结尾需要成对；引号写成 `\"`（MS CRT 规则），
  // 这样结尾是 `\` 的路径也不会吞掉右引号。
  let out = ''
  let backslashes = 0
  for (const character of text) {
    if (character === '\\') {
      backslashes += 1
      continue
    }
    if (character === '"') {
      out += `${'\\'.repeat(backslashes * 2 + 1)}"`
      backslashes = 0
      continue
    }
    out += `${'\\'.repeat(backslashes)}${character}`
    backslashes = 0
  }
  out += '\\'.repeat(backslashes * 2)
  return `"${out}"`
}

/**
 * 一条本机命令实际要启动什么。POSIX 原样传 argv（本来就不需要 shell）；Windows
 * 交给 cmd.exe 跑提前加好引号的整行——这就是不再需要 `shell:true` 的原因。
 */
export function localInvocation(command, args, platform = process.platform) {
  const list = (Array.isArray(args) ? args : [args]).map((arg) => String(arg))
  const name = String(command ?? '')
  if (platform !== 'win32') return { file: name, args: list, options: {} }
  const line = [name, ...list].map((arg) => quoteCmdArg(arg)).join(' ')
  return {
    file: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${line}"`],
    options: { windowsVerbatimArguments: true }
  }
}

export function runLocal(command, args, options = {}) {
  let invocation
  try {
    invocation = localInvocation(command, args)
  } catch (error) {
    return Promise.reject(error)
  }
  return new Promise((resolve, reject) => {
    execFile(invocation.file, invocation.args, {
      cwd: options.cwd,
      timeout: options.timeoutMs || 10 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
      shell: false,
      ...invocation.options,
      windowsHide: true
    }, (error, stdout, stderr) => {
      if (error) {
        const detail = tailLines(String(stderr || '').trim(), 8) || firstLine(error.message)
        const shown = singleLine([command, ...(Array.isArray(args) ? args : [])].slice(0, 3).join(' '), { max: 200 })
        reject(new Error(`${shown} 失败: ${detail}`))
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

// ZCode 3.17.2 `ssh.assetInstallMode`: local-download-upload moves the runtime
// artifacts over SFTP; remote-download lets the server fetch them itself.
export const DEFAULT_ASSET_INSTALL_MODE = 'local-download-upload'

export function assetInstallModeOf(host) {
  return host?.assetInstallMode === 'remote-download' ? 'remote-download' : DEFAULT_ASSET_INSTALL_MODE
}

export function formatMegabytes(bytes) {
  return `${(Number(bytes || 0) / 1048576).toFixed(1)} MB`
}

// Recursive size of a directory; used as the progress signal for a local npm
// install, whose piped output has nothing to parse.
export async function directorySize(root) {
  let total = 0
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    const entries = await readdir(current, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) stack.push(path)
      else if (entry.isFile()) total += (await stat(path).catch(() => null))?.size ?? 0
    }
  }
  return total
}

export async function downloadToFile(url, destination, { onProgress } = {}) {
  if (typeof fetch !== 'function') throw new Error('当前 dsh 运行时没有 fetch，无法本地下载资源')
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok) throw new Error(`下载失败（HTTP ${response.status}）：${url}`)
  const total = Number(response.headers.get('content-length') || 0)
  const handle = await open(destination, 'w')
  let received = 0
  try {
    for await (const chunk of response.body) {
      await handle.write(chunk)
      received += chunk.length
      onProgress?.(received, total)
    }
  } finally {
    await handle.close()
  }
  if (total > 0 && received !== total) throw new Error(`下载不完整（${received}/${total} 字节）：${url}`)
  return received
}

export function httpProbeCommand(port, nodeBin = 'node') {
  return [
    `if command -v curl >/dev/null 2>&1; then`,
    `  curl -s -o /dev/null -w '%{http_code}' --max-time 4 ${q(`http://127.0.0.1:${port}/`)} 2>/dev/null || true`,
    `elif command -v wget >/dev/null 2>&1; then`,
    `  wget -q -O /dev/null --timeout=4 ${q(`http://127.0.0.1:${port}/`)} >/dev/null 2>&1 && printf 200 || printf 000`,
    `else`,
    `  ${q(nodeBin)} -e ${q(`fetch('http://127.0.0.1:${port}/').then(r=>{console.log(r.status);process.exit(0)}).catch(()=>{console.log(0);process.exit(0)})`)} 2>/dev/null || printf 000`,
    `fi`
  ].join('\n')
}
