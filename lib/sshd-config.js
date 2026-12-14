// Deep reader for the OpenSSH *client* config (spec 0.5.0 C.1):
//
//   const { aliases, files, errors } = await parseSshConfig({ configPath, home, existing })
//
// - `home` is the SSH directory (`~/.ssh` by default), `configPath` the main
//   config file. Relative `Include` paths and relative IdentityFile paths are
//   resolved against `home`, `~` against the OS home.
// - Only `Host` blocks are imported. Wildcard/negated host patterns are shown
//   as "not importable" only via being skipped: they never become devices.
// - `Include` recursion is depth-limited (5), file-limited (32), cycles are
//   cut by remembered real paths, and includes resolving outside `home` are
//   ignored with an error instead of reading arbitrary files.
// - Parse problems never abort: one bad line is one entry in `errors`.
// - `existing` (the saved device list) is optional; when given each alias gets
//   its import `status`/`reason` (importable/imported/address-changed/
//   duplicate/unsupported).
//
// The pure helpers (`parseConfigText`, `parseConfigDirective`, ...) are exported
// so the rules can be unit-tested without touching the filesystem.

import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { homedir, userInfo } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'

export const SSH_CONFIG_MAX_DEPTH = 5
export const SSH_CONFIG_MAX_FILES = 32
export const SSH_CONFIG_MAX_BYTES = 1024 * 1024

export const IMPORTABLE = 'importable'
export const IMPORTED = 'imported'
export const ADDRESS_CHANGED = 'address-changed'
export const DUPLICATE = 'duplicate'
export const UNSUPPORTED = 'unsupported'

/**
 * A fatal read/parse failure (spec C.2: the route answers 400 config-parse-failed).
 * Per-line and per-include problems never throw; only an unreadable main config does.
 */
function configReadError(message) {
  return Object.assign(new Error(message), { code: 'config-parse-failed' })
}

/** Pipelines/callers want a stable fallback when os.userInfo() is unavailable. */
export function defaultOsUser() {
  try {
    return String(userInfo().username || '').trim() || 'root'
  } catch {
    return 'root'
  }
}

export function defaultHome() {
  return homedir()
}

/**
 * Remove an OpenSSH-style comment. Like OpenSSH, `#` starts a comment only at
 * the start of a token (line start or after whitespace) and never inside
 * quotes; `\#` is an escaped literal # and stays in the value.
 */
export function stripConfigComment(rawLine) {
  const text = String(rawLine ?? '')
  let out = ''
  let quote = ''
  let tokenStart = true
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      out += char
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      tokenStart = false
      out += char
      continue
    }
    if (char === '\\' && text[index + 1] === '#') {
      out += '#'
      tokenStart = false
      index += 1
      continue
    }
    if (char === '#' && tokenStart) break
    out += char
    if (/\s/u.test(char)) tokenStart = true
    else tokenStart = false
  }
  return out.trim()
}

/** Split one value into words, honouring single/double quotes. */
export function splitConfigWords(value) {
  const text = String(value ?? '')
  const words = []
  let current = ''
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) quote = ''
      else if (char === '\\' && index + 1 < text.length) {
        current += text[index + 1]
        index += 1
      } else current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/u.test(char)) {
      if (current) {
        words.push(current)
        current = ''
      }
      continue
    }
    current += char
  }
  if (current) words.push(current)
  return words
}

/**
 * Parse one config line into `{ key, value, words }`, `null` for blanks and
 * comments, or `{ malformed, text }` when the line cannot be understood.
 * Keyword handling is case-insensitive, `Key Value` and `Key=Value` both work.
 */
export function parseConfigDirective(rawLine) {
  const stripped = stripConfigComment(rawLine)
  if (!stripped) return null
  const words = splitConfigWords(stripped)
  if (words.length === 0) return null
  const head = words[0]
  if (!head || head.startsWith('=')) return { malformed: true, text: stripped }
  const equal = head.indexOf('=')
  if (equal > 0) {
    const key = head.slice(0, equal).trim().toLowerCase()
    const inline = head.slice(equal + 1)
    const rest = words.slice(1)
    const value = [inline, ...rest].filter(Boolean).join(' ')
    if (!key) return { malformed: true, text: stripped }
    return { key, value, words: value ? splitConfigWords(value) : [] }
  }
  return { key: head.toLowerCase(), value: words.slice(1).join(' '), words: words.slice(1) }
}

/** Host patterns containing `*`, `?` or starting with `!` are not devices. */
export function isLiteralHostPattern(pattern) {
  const text = String(pattern ?? '')
  if (!text) return false
  if (text.startsWith('!')) return false
  return !text.includes('*') && !text.includes('?')
}

/** `*`/`?` matcher for Include globs (no new dependency, no [] ranges). */
export function matchConfigGlob(pattern, name) {
  const patternText = String(pattern ?? '')
  const nameText = String(name ?? '')
  const escape = (char) => char.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  let source = '^'
  for (const char of patternText) {
    if (char === '*') source += '.*'
    else if (char === '?') source += '.'
    else source += escape(char)
  }
  source += '$'
  return new RegExp(source, 'u').test(nameText)
}

/** Expand one config path against `~` and the SSH directory. */
export function expandConfigPath(value, home) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return resolve(join(homedir(), text.slice(2)))
  if (isAbsolute(text)) return resolve(text)
  return resolve(home || join(homedir(), '.ssh'), text)
}

/**
 * Absolute form used to compare a config IdentityFile with a saved device's
 * privateKeyPath (the device path may still be stored as `~/...`).
 */
export function normalizeKeyPath(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (text === '~') return homedir()
  if (text.startsWith('~/') || text.startsWith('~\\')) return resolve(join(homedir(), text.slice(2)))
  return resolve(text)
}

function hostKey(host) {
  return String(host ?? '').trim().toLowerCase()
}

function portNumber(value) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 22
}

function deviceAddressRows(device) {
  const rows = []
  if (!device) return rows
  // Spec C.1 compares "线路地址": prefer the saved routes, and fall back to the
  // device address only for records that predate routes.
  const routes = Array.isArray(device.routes) ? device.routes : []
  if (routes.length > 0) {
    for (const route of routes) {
      if (!route || !String(route.host || '').trim()) continue
      rows.push({ host: route.host, port: portNumber(route.port), username: String(route.username || '') })
    }
    return rows
  }
  if (String(device.host || '').trim()) {
    rows.push({ host: device.host, port: portNumber(device.port), username: String(device.username || '') })
  }
  return rows
}

function sameImportAddress(device, alias, osUser) {
  if (!device) return false
  const username = String(alias.user || osUser || '').trim()
  const targetKey = normalizeKeyPath(alias.identityFile)
  if (hostKey(device.host) !== hostKey(alias.host)) return false
  if (portNumber(device.port) !== portNumber(alias.port)) return false
  if (String(device.username || '').trim() !== username) return false
  return normalizeKeyPath(device.auth?.privateKeyPath) === targetKey
}

/** Host names come from a user-editable file: no control characters. */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u

/**
 * Expand one `ProxyJump` value into the hop list the import path materializes,
 * in connect order: `a,b` means `a → b → target` (OpenSSH's own semantics).
 * `none`, an empty value and unusable tokens mean "direct".
 *
 * Each hop is `{ user, host, port }`; `user` is `''` and `port` is `0` when the
 * value left them to the `Host` block the hop names, so the caller can inherit
 * both from that alias (`~/.ssh/config` allows bare alias names here).
 */
export function parseProxyJump(value) {
  const raw = String(value ?? '').trim()
  if (!raw || raw.toLowerCase() === 'none') return []
  const hops = []
  for (const part of raw.split(',')) {
    const token = part.trim()
    if (!token) continue
    const at = token.lastIndexOf('@')
    const user = at >= 0 ? token.slice(0, at).trim() : ''
    const rest = at >= 0 ? token.slice(at + 1).trim() : token
    if (!rest) continue
    let host = rest
    let port = 0
    if (rest.startsWith('[')) {
      // Bracketed IPv6 literal: `[::1]` or `[::1]:2222`.
      const close = rest.indexOf(']')
      if (close <= 1) continue
      host = rest.slice(1, close)
      const tail = rest.slice(close + 1)
      if (tail.startsWith(':')) port = normalizeImportPort(tail.slice(1))
    } else {
      const colon = rest.lastIndexOf(':')
      if (colon > 0 && /^\d+$/u.test(rest.slice(colon + 1))) {
        host = rest.slice(0, colon)
        port = normalizeImportPort(rest.slice(colon + 1))
      }
    }
    if (!host || CONTROL_CHARS.test(host)) continue
    hops.push({ user, host, port })
  }
  return hops
}

function normalizeImportPort(value) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0
}

/**
 * Import status for one parsed alias (spec C.1 table). `existing` is the saved
 * device list; addresses are compared through the device's lines so a device
 * whose fallback line matches counts as duplicate too.
 */
export function computeAliasStatus(alias, { existing = [], osUser = defaultOsUser() } = {}) {
  if (!alias || alias.supported === false) {
    return {
      status: UNSUPPORTED,
      reason: alias?.reason || '不支持的自定义代理（ProxyCommand）'
    }
  }
  const username = String(alias.user || osUser || '').trim()
  const imported = existing.find((device) => device
    && String(device.source || '') === 'ssh-config'
    && String(device.sourceAlias || '') === alias.alias)
  if (imported) {
    if (sameImportAddress(imported, alias, osUser)) return { status: IMPORTED, reason: '' }
    return {
      status: ADDRESS_CHANGED,
      reason: '地址、端口、用户名或私钥与已导入的设备不同，可用「同步」更新'
    }
  }
  const duplicate = existing.find((device) => {
    if (!device) return false
    return deviceAddressRows(device).some((row) => hostKey(row.host) === hostKey(alias.host)
      && portNumber(row.port) === portNumber(alias.port)
      && String(row.username || '').trim() === username)
  })
  if (duplicate) {
    return {
      status: DUPLICATE,
      reason: `可能重复：设备「${String(duplicate.name || duplicate.id || '')}」已有相同线路地址`
    }
  }
  return { status: IMPORTABLE, reason: '' }
}

function sortEntries(entries) {
  return entries.sort((left, right) => (left.order || 0) - (right.order || 0))
}

/**
 * Pure text parser. Returns raw aliases (all IdentityFile candidates kept in
 * order; existence is checked by the async reader), Include directives and
 * ordered entries so the recursive reader can interleave them like OpenSSH.
 */
export function parseConfigText(text, file, { lineOffset = 0, maxBytes = SSH_CONFIG_MAX_BYTES } = {}) {
  const aliases = []
  const includes = []
  const entries = []
  const errors = []

  const report = (line, message) => {
    errors.push({ file: String(file ?? ''), line: Number(line) || 0, message })
  }

  const flush = () => {
    if (!block) return
    const proxyJump = block.proxyJump.trim()
    const proxyCommand = block.proxyCommand.trim()
    const reasons = []
    const kinds = []
    // ProxyJump is importable: every hop becomes a device of its own and the
    // imported line points at the last one (`route.via`). Only ProxyCommand
    // stays unsupported — it needs a local transport this plugin cannot build.
    if (proxyCommand) {
      reasons.push('不支持 ProxyCommand 自定义代理')
      kinds.push('proxy-command')
    }
    const supported = reasons.length === 0
    const reason = reasons.join('；')
    for (const pattern of block.patterns) {
      if (!isLiteralHostPattern(pattern)) continue
      const alias = {
        alias: pattern,
        host: block.hostname || pattern,
        port: block.port == null ? 22 : block.port,
        user: block.user,
        identityFiles: block.identityFiles.slice(),
        sourceFile: String(file ?? ''),
        sourceLine: block.line,
        supported,
        unsupportedKind: kinds.join('+'),
        proxyJump,
        proxyCommand,
        reason
      }
      aliases.push(alias)
      entries.push({ kind: 'alias', alias, order: block.order })
    }
    block = null
  }

  let block = null
  let mode = 'global' // global -> host -> match; only Host blocks become devices
  let sequence = 0

  const lines = String(text ?? '').split(/\r?\n/u)
  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1 + lineOffset
    const parsed = parseConfigDirective(lines[index])
    if (!parsed) continue
    if (parsed.malformed) {
      report(lineNumber, `无法解析这一行：「${parsed.text.slice(0, 120)}」`)
      continue
    }
    const { key, value, words } = parsed
    sequence += 1

    if (key === 'host') {
      flush()
      mode = 'host'
      block = {
        line: lineNumber,
        order: sequence,
        patterns: words,
        hostname: '',
        port: null,
        user: '',
        identityFiles: [],
        proxyJump: '',
        proxyCommand: ''
      }
      if (block.patterns.length === 0) report(lineNumber, 'Host 行没有指定别名')
      continue
    }
    if (key === 'match') {
      flush()
      mode = 'match'
      continue
    }
    // Match blocks are skipped whole: their options apply to a user/address
    // condition, not to the device we import. A following Host line starts a
    // normal block again (OpenSSH does not allow Host inside Match).
    if (mode === 'match') continue

    if (key === 'include') {
      const include = { words, value, sourceFile: String(file ?? ''), sourceLine: lineNumber }
      includes.push(include)
      entries.push({ kind: 'include', include, order: sequence })
      continue
    }
    if (key === 'hostname') {
      if (block && !block.hostname) block.hostname = value
      continue
    }
    if (key === 'port') {
      if (!block) continue
      const port = Number(value)
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        report(lineNumber, `Port 不是合法端口（${value}），按 22 处理`)
        continue
      }
      if (block.port == null) block.port = port
      continue
    }
    if (key === 'user') {
      if (block && !block.user) block.user = value
      continue
    }
    if (key === 'identityfile') {
      if (block && value) block.identityFiles.push(value)
      continue
    }
    if (key === 'proxyjump') {
      if (block && !block.proxyJump) block.proxyJump = value
      continue
    }
    if (key === 'proxycommand') {
      if (block && !block.proxyCommand) block.proxyCommand = value
      continue
    }
    // Any other directive (top-level or inside a Host block) is ignored: the
    // import only needs address/user/key, not the full option set.
  }
  flush()
  sortEntries(entries)
  return { aliases, includes, entries, errors }
}

function isWithin(parentReal, childReal) {
  const parent = String(parentReal || '').replace(/[\\/]+$/u, '').toLowerCase()
  const child = String(childReal || '').toLowerCase()
  if (!parent || !child) return false
  return child === parent || child.startsWith(`${parent}${sep}`)
}

/**
 * Read the config tree. Returns raw aliases with `identityFiles` candidates;
 * the caller resolves the first existing one and annotates status.
 */
async function readConfigTree({ configPath, home, maxDepth, maxFiles, maxBytes }) {
  const aliases = []
  const files = []
  const errors = []
  const seenAliases = new Set()
  const visited = new Set()
  const homeReal = await realpath(home).catch(() => resolve(home))
  const mainPath = resolve(configPath)

  const mainInfo = await stat(mainPath).catch((error) => error)
  if (!mainInfo || mainInfo instanceof Error) {
    if (!mainInfo) return { aliases, files, errors }
    // A missing main config is a normal, supported state (spec C.1).
    if (mainInfo.code === 'ENOENT' || mainInfo.code === 'ENOTDIR') return { aliases, files, errors }
    // Any other stat failure means the config exists but cannot be read; that is
    // fatal for the route (spec C.2) instead of a per-file warning.
    throw configReadError(`无法读取 SSH config：${mainInfo.code || mainInfo.message || mainInfo}`)
  }
  if (!mainInfo.isFile()) throw configReadError('SSH config 不是普通文件')

  const addError = (file, line, message) => errors.push({ file: String(file || ''), line: Number(line) || 0, message })

  async function readOne(file, depth) {
    if (depth > maxDepth) {
      addError(file, 0, `Include 嵌套超过 ${maxDepth} 层，已停止读取`)
      return
    }
    if (files.length >= maxFiles) {
      addError(file, 0, `已读取 ${maxFiles} 个文件（上限），忽略：${file}`)
      return
    }
    const real = await realpath(file).catch(() => resolve(file))
    if (visited.has(real)) return
    visited.add(real)

    let buffer
    try {
      buffer = await readFile(real)
    } catch (error) {
      // The main config is the user's explicit intent: failing to read it is
      // fatal, while a broken Include stays a warning (spec C.1/C.2).
      if (depth === 0) throw configReadError(`无法读取 SSH config：${error?.code || error?.message || error}`)
      addError(real, 0, `无法读取文件：${error?.code || error?.message || error}`)
      return
    }
    let text = buffer.toString('utf8')
    if (buffer.length > maxBytes) {
      text = buffer.subarray(0, maxBytes).toString('utf8')
      const lastBreak = text.lastIndexOf('\n')
      if (lastBreak > 0) text = text.slice(0, lastBreak + 1)
      addError(real, 0, `文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB，只解析前 ${Math.round(maxBytes / 1024 / 1024)} MB`)
    }
    files.push(real)

    const parsed = parseConfigText(text, real)
    for (const row of parsed.errors) errors.push(row)
    for (const entry of parsed.entries) {
      if (entry.kind === 'alias') {
        if (seenAliases.has(entry.alias.alias)) continue
        seenAliases.add(entry.alias.alias)
        aliases.push(entry.alias)
        continue
      }
      await readInclude(entry.include, depth)
    }
  }

  async function readInclude(include, depth) {
    const patterns = Array.isArray(include.words) && include.words.length > 0
      ? include.words
      : (include.value ? splitConfigWords(include.value) : [])
    for (const pattern of patterns) {
      const target = expandConfigPath(pattern, home)
      if (!target) continue
      const glob = pattern.includes('*') || pattern.includes('?')
      if (glob) {
        const directory = resolve(target, '..')
        const base = target.slice(directory.length).replace(/^[\\/]+/u, '')
        let names
        try {
          const rows = await readdir(directory, { withFileTypes: true })
          names = rows.filter((row) => row.isFile() || row.isSymbolicLink()).map((row) => row.name)
        } catch (error) {
          addError(target, include.sourceLine, `Include 目录无法读取：${error?.code || error?.message || error}`)
          continue
        }
        const matched = names.filter((name) => matchConfigGlob(base, name)).sort()
        for (const name of matched) {
          const candidate = resolve(directory, name)
          const real = await realpath(candidate).catch(() => '')
          if (!real) {
            addError(candidate, include.sourceLine, 'Include 文件不存在')
            continue
          }
          if (!isWithin(homeReal, real)) {
            addError(candidate, include.sourceLine, `Include 越出 ${home} 目录，已忽略`)
            continue
          }
          if (depth + 1 > maxDepth) {
            addError(candidate, include.sourceLine, `Include 嵌套超过 ${maxDepth} 层，已停止读取`)
            continue
          }
          await readOne(real, depth + 1)
        }
        continue
      }
      const real = await realpath(target).catch(() => '')
      if (!real) {
        addError(target, include.sourceLine, `Include 文件不存在：${target}`)
        continue
      }
      if (!isWithin(homeReal, real)) {
        addError(target, include.sourceLine, `Include 越出 ${home} 目录，已忽略`)
        continue
      }
      if (depth + 1 > maxDepth) {
        addError(target, include.sourceLine, `Include 嵌套超过 ${maxDepth} 层，已停止读取`)
        continue
      }
      await readOne(real, depth + 1)
    }
  }

  await readOne(mainPath, 0)
  return { aliases, files, errors }
}

/**
 * Spec C.1 entry point.
 *
 * @param {object} options
 * @param {string} [options.configPath] main config (`<home>/config` by default)
 * @param {string} [options.home] SSH directory (`~/.ssh` by default)
 * @param {Array}  [options.existing] saved devices, for status annotation
 * @param {string} [options.osUser] local user used when a block has no `User`
 * @returns {Promise<{aliases: Array, files: string[], errors: Array}>}
 */
export async function parseSshConfig({
  configPath,
  home = join(defaultHome(), '.ssh'),
  existing = [],
  osUser = defaultOsUser(),
  maxDepth = SSH_CONFIG_MAX_DEPTH,
  maxFiles = SSH_CONFIG_MAX_FILES,
  maxBytes = SSH_CONFIG_MAX_BYTES
} = {}) {
  const sshDir = resolve(home)
  const tree = await readConfigTree({
    configPath: resolve(configPath || join(sshDir, 'config')),
    home: sshDir,
    maxDepth,
    maxFiles,
    maxBytes
  })
  const aliases = []
  for (const raw of tree.aliases) {
    const identityFile = await pickIdentityFile(raw.identityFiles, sshDir)
    const alias = {
      alias: raw.alias,
      host: raw.host,
      port: raw.port,
      user: raw.user,
      identityFile,
      proxyJump: raw.proxyJump,
      sourceFile: raw.sourceFile,
      sourceLine: raw.sourceLine,
      supported: raw.supported,
      status: IMPORTABLE,
      reason: ''
    }
    const annotated = computeAliasStatus({ ...alias, reason: raw.reason }, { existing, osUser })
    alias.status = annotated.status
    alias.reason = annotated.reason
    aliases.push(alias)
  }
  return { aliases, files: tree.files, errors: tree.errors }
}

async function pickIdentityFile(candidates, home) {
  for (const value of Array.isArray(candidates) ? candidates : []) {
    const path = expandConfigPath(value, home)
    if (!path) continue
    try {
      const info = await stat(path)
      if (info.isFile()) return path
    } catch {
      // Try the next IdentityFile; OpenSSH does the same.
    }
  }
  return ''
}

/**
 * Convenience wrapper kept for callers that start from the OS home directory
 * (`homeDir` = user home, not `~/.ssh`). The status/rules are identical.
 */
export async function readSshConfigDeep({
  homeDir = defaultHome(),
  existing = [],
  osUser = defaultOsUser(),
  configPath,
  maxDepth = SSH_CONFIG_MAX_DEPTH,
  maxFiles = SSH_CONFIG_MAX_FILES,
  maxBytes = SSH_CONFIG_MAX_BYTES
} = {}) {
  const home = join(homeDir, '.ssh')
  return await parseSshConfig({
    configPath: configPath || join(home, 'config'),
    home,
    existing,
    osUser,
    maxDepth,
    maxFiles,
    maxBytes
  })
}