// AUTO-GENERATED from lib/targets.js by scripts/vendor-packages.mjs - do not edit by hand.
// Dispatches the plugin's transport calls to the right backend:
//   kind === 'ssh'    -> SSHPool   (ssh2)
//   kind === 'wsl'    -> WSLBackend (wsl.exe --exec bash -lc)
//   kind === 'docker' -> DockerBackend (docker exec -i ... sh -lc)
//
// The rest of the host half (RemoteManager, SessionBridge, routes) only ever
// talks to this facade, exactly like it used to talk to SSHPool directly.

import { DockerBackend, WSLBackend, isValidWslUser } from './local.js'
import { assertSingleLine, q } from './util.js'

/** SSH 用户名的单行边界：长度 ≤ 64，不含空白/控制字符/分隔符。 */
export function assertSshUsername(value) {
  const text = assertSingleLine(value, { max: 64, label: 'SSH 用户名' })
  if (/[\s@:/\\]/u.test(text)) throw new Error('SSH 用户名不能包含空格、冒号、斜杠或 @')
  return text
}

/** SSH 主机地址的单行边界：主机名/IPv6 均不含控制字符。 */
export function assertSshHost(value) {
  return assertSingleLine(value, { max: 255, label: 'SSH 主机地址' })
}

export function targetKind(host) {
  return host?.kind === 'wsl' || host?.kind === 'docker' ? host.kind : 'ssh'
}

/** A stable identity for a target, used to detect duplicates across kinds and ports. */
export function targetIdentity(host) {
  const kind = targetKind(host)
  if (kind === 'wsl') {
    return `wsl:${String(host.distro ?? '').trim().toLowerCase() || 'default'}\0${String(host.user ?? '').trim()}`
  }
  if (kind === 'docker') return `docker:${String(host.container ?? '').trim()}`
  return `ssh:${String(host.host ?? '').trim().toLowerCase()}:${Number(host.port) || 22}:${String(host.username ?? '').trim()}`
}

/** Whether two saved devices point at the same machine, user and port. */
export function isSameTarget(left, right) {
  const leftKind = targetKind(left)
  if (leftKind !== targetKind(right)) return false
  if (leftKind === 'wsl') {
    return (String(left.distro ?? '').trim() || 'default') === (String(right.distro ?? '').trim() || 'default')
      && (String(left.user ?? '').trim()) === (String(right.user ?? '').trim())
  }
  if (leftKind === 'docker') return String(left.container ?? '').trim() === String(right.container ?? '').trim()
  return String(left.host ?? '').trim().toLowerCase() === String(right.host ?? '').trim().toLowerCase()
    && (Number(left.port) || 22) === (Number(right.port) || 22)
    && String(left.username ?? '').trim() === String(right.username ?? '').trim()
}

export function validateTarget(host) {
  const kind = targetKind(host)
  if (kind === 'wsl') {
    // WSL is a Windows-desktop-only target: reject it on every entry point
    // (save/test/prepare), not just in the renderer.
    if (process.platform !== 'win32') throw new Error('WSL 连接仅支持在 Windows 上使用')
    if (host.user && !isValidWslUser(host.user)) {
      throw new Error('Linux 用户名不能包含控制字符、冒号、斜杠或反斜杠，且长度不能超过 64 个字符。')
    }
    return
  }
  if (kind === 'docker') {
    if (!String(host.container ?? '').trim()) throw new Error('容器名或 ID 不能为空')
    return
  }
  const rawHostname = String(host.host ?? '')
  if (!rawHostname.trim()) throw new Error('host is required')
  // SEC-02：username 会写进远端 unit 的 User=，host/线路地址会写进 known_hosts 键
  // 与日志；换行/控制字符在这两处都会变成第二条记录，所以在保存边界就拒绝。
  assertSshHost(rawHostname)
  const rawUsername = String(host.username ?? '')
  if (rawUsername.trim()) assertSshUsername(rawUsername)
  if (host.auth?.kind === 'key') {
    if (!String(host.auth.privateKeyPath ?? '').trim()) throw new Error('private key path is required')
  }
  for (const route of Array.isArray(host.routes) ? host.routes : []) {
    if (!route || typeof route !== 'object') continue
    if (String(route.host ?? '').trim()) assertSshHost(route.host)
    if (String(route.username ?? '').trim()) assertSshUsername(route.username)
  }
}

export class TargetPool {
  constructor({ sshPool, log = () => {} }) {
    this.ssh = sshPool
    this.log = log
    this.localById = new Map()
    this.localByIdentity = new Map()
    this.disposed = false
  }

  kind(host) {
    return targetKind(host)
  }

  backend(host) {
    const kind = targetKind(host)
    if (kind === 'ssh') return null
    const identity = targetIdentity(host)
    const idKey = host.id ? String(host.id) : ''
    const cached = (idKey && this.localById.get(idKey)) || this.localByIdentity.get(identity)
    if (cached) return cached
    const backend = kind === 'wsl'
      ? new WSLBackend({ distro: host.distro, user: host.user })
      : new DockerBackend({ container: host.container })
    if (idKey) this.localById.set(idKey, backend)
    this.localByIdentity.set(identity, backend)
    return backend
  }

  /** Recorded host key for an SSH target; local backends never have one. */
  hostKeyFor(host) {
    if (this.backend(host)) return null
    return this.ssh.hostKeyFor(host)
  }

  async forgetHostKey(host) {
    if (this.backend(host)) return false
    return await this.ssh.forgetHostKey(host)
  }

  async exec(host, command, options = {}) {
    const backend = this.backend(host)
    if (!backend) return await this.ssh.exec(host, command, options)
    return await backend.exec(command, options)
  }

  /** Incremental exec used by the session bridge's live-turn tail. */
  async execStream(host, command, options = {}) {
    const backend = this.backend(host)
    if (!backend) return await this.ssh.execStream(host, command, options)
    return await backend.execStream(command, options)
  }

  async run(host, command, options = {}) {
    const backend = this.backend(host)
    if (!backend) return await this.ssh.run(host, command, options)
    return await backend.run(command, options)
  }

  async upload(host, localPath, remotePath, options = {}) {
    const backend = this.backend(host)
    if (!backend) return await this.ssh.upload(host, localPath, remotePath, options)
    return await backend.upload(localPath, remotePath)
  }

  async writeFile(host, remotePath, content, mode = 0o600) {
    const backend = this.backend(host)
    if (!backend) return await this.ssh.writeFile(host, remotePath, content, mode)
    return await backend.writeFile(remotePath, content, mode)
  }

  /** Directory listing for the embedded browser. */
  async listDirs(host, path) {
    const backend = this.backend(host)
    if (!backend) {
      const client = await this.ssh.client(host)
      const rows = await new Promise((resolvePromise, reject) => {
        client.sftp((error, sftp) => {
          if (error) {
            reject(error)
            return
          }
          sftp.readdir(path, (readError, list) => {
            sftp.end()
            if (readError) reject(readError)
            else resolvePromise(list || [])
          })
        })
      })
      return rows
        .filter((row) => row.filename !== '.' && row.filename !== '..')
        .map((row) => ({
          name: row.filename,
          dir: row.attrs?.isDirectory?.() === true,
          size: row.attrs?.size ?? null,
          mtime: row.attrs?.mtime ? new Date(row.attrs.mtime * 1000).toISOString() : null
        }))
    }
    return await backend.listDirs(path)
  }

  /**
   * Bounded text read for the remote file panel. At most `maxBytes` are
   * returned; `truncated` says whether the file continues past that point and
   * `binary` whether the head contains a NUL (so the panel can say so instead
   * of rendering mojibake).
   */
  async readFile(host, remotePath, maxBytes = 256 * 1024) {
    const limit = Math.max(1024, Math.min(Number(maxBytes) || 262144, 1024 * 1024))
    const target = String(remotePath || '')
    const backend = this.backend(host)
    if (backend) {
      const result = await backend.run(`head -c ${limit + 1} ${q(target)}`, { timeoutMs: 20000 })
      const text = String(result.stdout ?? '')
      const bytes = Buffer.from(text, 'utf8')
      return {
        text: bytes.subarray(0, limit).toString('utf8'),
        truncated: bytes.length > limit,
        binary: bytes.includes(0)
      }
    }
    const client = await this.ssh.client(host)
    const head = await new Promise((resolvePromise, reject) => {
      client.sftp((error, sftp) => {
        if (error) {
          reject(error)
          return
        }
        sftp.open(target, 'r', (openError, handle) => {
          if (openError) {
            sftp.end()
            reject(openError)
            return
          }
          const buffer = Buffer.alloc(limit + 1)
          sftp.read(handle, buffer, 0, limit + 1, 0, (readError, bytesRead) => {
            sftp.close(handle, () => sftp.end())
            if (readError) reject(readError)
            else resolvePromise(buffer.subarray(0, bytesRead))
          })
        })
      })
    })
    return {
      text: head.subarray(0, limit).toString('utf8'),
      truncated: head.length > limit,
      binary: head.includes(0)
    }
  }

  async probe(host) {
    const backend = this.backend(host)
    if (!backend) return await this.ssh.probe(host)
    const started = Date.now()
    try {
      await backend.resolveInfo()
      const latencyMs = Date.now() - started
      const platform = (await backend.execSimple('uname -s')).trim()
      const arch = (await backend.execSimple('uname -m')).trim()
      const home = (await backend.execSimple('printf %s "$HOME"')).trim()
      const nodePath = (await backend.execSimple('command -v node 2>/dev/null || true')).trim()
      const node = (await backend.execSimple('node -v 2>/dev/null || true')).trim()
      const distro = await backend.execSimple('printf %s "${WSL_DISTRO_NAME:-}"').catch(() => '')
      return {
        ok: true,
        latencyMs,
        platform,
        arch,
        home,
        nodePath,
        node,
        kind: backend.kind,
        distro: String(distro || '').trim(),
        // 0.6.0 (W3a): a local backend has no SSH channel, so no SSH device can
        // ride on it as a jump and probing it closes nothing. Reported as 0 so
        // the probe result keeps one shape for both backends.
        cascadeClosed: 0
      }
    } finally {
      try {
        backend.dispose()
      } catch {
        // ignore
      }
      for (const [key, value] of this.localById) {
        if (value === backend) this.localById.delete(key)
      }
      for (const [key, value] of this.localByIdentity) {
        if (value === backend) this.localByIdentity.delete(key)
      }
    }
  }

  closeHost(hostId) {
    this.ssh.closeHost(hostId)
    const backend = this.localById.get(String(hostId))
    if (backend) {
      this.localById.delete(String(hostId))
      for (const [key, value] of this.localByIdentity) {
        if (value === backend) this.localByIdentity.delete(key)
      }
      try {
        backend.dispose()
      } catch {
        // ignore
      }
    }
  }

  /**
   * 0.6.0 (W3a): pooled connections that would lose their channel if `hostId`
   * were closed, because they use it as their jump. Pure passthrough — the SSH
   * pool owns the bookkeeping, and a local backend can never be a jump.
   */
  dependentsOf(hostId) {
    return this.ssh.dependentsOf(hostId)
  }

  dispose() {
    this.disposed = true
    for (const backend of new Set([...this.localById.values(), ...this.localByIdentity.values()])) {
      try {
        backend.dispose()
      } catch {
        // ignore
      }
    }
    this.localById.clear()
    this.localByIdentity.clear()
    this.ssh.dispose()
  }
}
