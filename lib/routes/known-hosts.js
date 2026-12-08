// Known-hosts dialog routes (spec 0.5.0 C.4).
//
//   GET  /ssh-remote/known-hosts          recorded host keys + matching devices
//   GET  /ssh-remote/known-hosts/pending  fingerprints a check just refused (read-only)
//   POST /ssh-remote/known-hosts/forget   {hostKey} -> forget one key
//   POST /ssh-remote/known-hosts/confirm  {hostKey} -> confirm a fingerprint
//
// The data belongs to the SSH transport (`SSHPool.knownHosts`, a JSON object
// keyed `host:port`) reached through the `TargetPool` facade (`pool.ssh`).
// Nothing here mutates the transport beyond the existing `forgetHostKey()`.
//
// 0.6.0 B-27: confirming a host key is *not* a credential step. The confirm
// route only reads the stored device records to decide what the device's
// `hostKeyMode` allows, and refuses any request body that carries a credential
// (`password`/`passphrase`/`auth`/…). It never writes `hosts[].auth`, and it
// never writes a fingerprint itself: the trusted key is learned by the next
// connection under that mode (accept-new remembers it, verify refuses it, off
// does not check at all). What it *can* show is the fingerprint the refused
// handshake presented — the transport keeps that evidence in memory and the
// read-only pending route below exposes it; the pending row disappears once the
// key is accepted, confirmed or forgotten.

import { errorText, redactText } from '../util.js'
import { sendRedactedError } from './transfer.js'
import { readBody, sendJson } from './support.js'

// SEC-11：hostKey 来自请求体。旧实现把原值直接插进 404 错误体和控制台日志，
// 一个 1 MB 或带换行的串就能撑爆 toast、伪造额外日志行。请求侧先校验单行/限长，
// 展示与日志侧再截断（错误文案不回显原值）。
export const MAX_HOST_KEY_LENGTH = 300
export const MAX_HOST_KEY_DISPLAY = 120

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_ALL = /[\u0000-\u001f\u007f]/gu

/** `host:port` -> `{host, port}`。IPv6 字面量含冒号，按最后一个冒号拆。 */
export function parseKnownHostKey(key) {
  const text = String(key ?? '').trim()
  if (!text || CONTROL_CHARS.test(text)) return null
  const index = text.lastIndexOf(':')
  if (index > 0) {
    const port = Number(text.slice(index + 1))
    if (Number.isInteger(port) && port > 0 && port <= 65535) {
      return { host: text.slice(0, index), port }
    }
  }
  return { host: text, port: 22 }
}

/**
 * 请求体里的 hostKey：合法返回 `{key}`，否则返回 `{error}`。
 * 错误文案只说规则，不回显请求原值（避免超长/换行注入错误体）。
 */
export function readHostKeyInput(value) {
  const key = String(value ?? '').trim()
  if (!key) return { error: 'hostKey 必填' }
  if (key.length > MAX_HOST_KEY_LENGTH) return { error: `hostKey 长度不能超过 ${MAX_HOST_KEY_LENGTH} 个字符` }
  if (CONTROL_CHARS.test(key)) return { error: 'hostKey 不能包含换行或控制字符' }
  return { key }
}

/** 单行展示串：控制字符替换为 `?`，超长截断后再拼接。 */
function singleLineDisplay(value, max = MAX_HOST_KEY_DISPLAY) {
  const text = String(value ?? '').replace(CONTROL_CHARS_ALL, '?').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** hostKey 的展示/日志拼写：单行且限长。 */
export function displayHostKey(value) {
  return singleLineDisplay(value)
}

function portNumber(value) {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 22
}

function holderOf(pool) {
  if (pool?.ssh && (pool.ssh.knownHosts || typeof pool.ssh.loadKnownHosts === 'function')) return pool.ssh
  return pool || null
}

/** The in-memory known-hosts object, loaded from disk on first use if needed. */
export async function readKnownHosts(pool) {
  const holder = holderOf(pool)
  if (!holder) return {}
  if (holder.knownHosts && typeof holder.knownHosts === 'object') return holder.knownHosts
  if (typeof holder.loadKnownHosts === 'function') {
    try {
      const loaded = await holder.loadKnownHosts()
      if (loaded && typeof loaded === 'object') return loaded
    } catch {
      // An unreadable known_hosts file means "nothing trusted yet"; the next
      // connection learns the key again instead of failing the dialog.
    }
  }
  return {}
}

function addressOf(device) {
  // Spec C.4 associates through the saved lines (routes/active route); only
  // pre-v3 records without routes fall back to the plain device address.
  const rows = []
  const routes = Array.isArray(device?.routes) ? device.routes : []
  if (routes.length > 0) {
    for (const route of routes) {
      if (String(route?.host || '').trim()) rows.push({ host: route.host, port: portNumber(route.port) })
    }
    return rows
  }
  if (String(device?.host || '').trim()) rows.push({ host: device.host, port: portNumber(device.port) })
  return rows
}

/** Saved devices whose address (device or any line) matches this host key. */
export function devicesForHostKey(store, host, port) {
  const rows = Array.isArray(store?.hosts) ? store.hosts : []
  const wantedHost = String(host ?? '').trim().toLowerCase()
  const wantedPort = portNumber(port)
  return rows.filter((device) => addressOf(device).some((row) => (
    String(row.host || '').trim().toLowerCase() === wantedHost && portNumber(row.port) === wantedPort
  )))
}

/**
 * One dialog row (spec C.4 entry shape). The transport entry is
 * `{algo, fingerprint, firstSeen, lastSeen}`; alternative spellings are
 * accepted so an older known_hosts.json still renders.
 */
export function publicKnownHostEntry(hostKey, entry, { store } = {}) {
  // 磁盘上的键也可能来自旧 state/手工编辑：出口先做单行限长，再解析。
  const key = displayHostKey(hostKey)
  const parsed = parseKnownHostKey(key) || { host: key, port: 22 }
  const hosts = devicesForHostKey(store, parsed.host, parsed.port)
    .map((device) => ({ id: String(device.id || ''), name: String(device.name || '') }))
  const body = entry && typeof entry === 'object' ? entry : {}
  return {
    hostKey: key,
    address: key,
    host: parsed.host,
    port: parsed.port,
    algorithm: String(body.algorithm ?? body.algo ?? ''),
    fingerprint: String(body.fingerprint ?? body.hash ?? ''),
    firstSeen: String(body.firstSeen ?? body.addedAt ?? ''),
    lastSeen: String(body.lastSeen ?? body.lastSeenAt ?? ''),
    hosts
  }
}

/** Build the GET payload, newest-seen first. */
export async function buildKnownHostsReport({ store, pool } = {}) {
  const known = await readKnownHosts(pool)
  const entries = Object.entries(known)
    .map(([hostKey, entry]) => publicKnownHostEntry(hostKey, entry, { store }))
    .sort((left, right) => {
      const bySeen = String(right.lastSeen || '').localeCompare(String(left.lastSeen || ''))
      if (bySeen !== 0) return bySeen
      return left.hostKey.localeCompare(right.hostKey)
    })
  return { entries }
}

/** Serve GET /ssh-remote/known-hosts. */
export async function handleKnownHostsRead({ store, pool, log } = {}, req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
  try {
    const report = await buildKnownHostsReport({ store, pool })
    return sendJson(res, 200, { ok: true, entries: report.entries })
  } catch (error) {
    // H-4: the readable half goes through redactText — a failed read of this
    // machine's known_hosts.json must not put its absolute path in the body.
    log?.('warn', redactText(`[ssh] known-hosts read failed: ${errorText(error)}`, { store }))
    return sendRedactedError(res, 400, error, { store })
  }
}

// ── pending refusals (0.6.0 B-27) ───────────────────────────────────────────

/**
 * Build the GET /pending payload: one row per address whose last connection
 * presented a fingerprint the host-key check refused.
 *
 * Transport evidence is `{hostKey, host, port, expected, presented, algorithm,
 * at, deviceId}` (see `SSHPool.hostKeyMismatches()`); this adds the saved
 * devices behind the address so the dialog can name them. A transport that
 * cannot report evidence (older build, test fake) answers an empty list rather
 * than failing the dialog.
 */
export function buildPendingHostKeyReport({ store, pool } = {}) {
  const holder = holderOf(pool)
  const rows = typeof holder?.hostKeyMismatches === 'function' ? holder.hostKeyMismatches() : []
  const entries = rows
    .map((row) => {
      const host = singleLineDisplay(row?.host ?? '')
      const port = portNumber(row?.port)
      const hostKey = displayHostKey(String(row?.hostKey ?? `${host}:${port}`))
      return {
        hostKey,
        address: hostKey,
        host,
        port,
        // 传输侧证据来自握手，正常是短串；出口统一限长单行，防御坏 fake/旧数据。
        expected: singleLineDisplay(String(row?.expected ?? ''), 200),
        presented: singleLineDisplay(String(row?.presented ?? ''), 200),
        algorithm: singleLineDisplay(String(row?.algorithm ?? ''), 80),
        at: singleLineDisplay(String(row?.at ?? ''), 40),
        hosts: devicesForHostKey(store, host, port)
          .map((device) => ({ id: String(device.id || ''), name: String(device.name || '') }))
      }
    })
    .sort((left, right) => String(right.at).localeCompare(String(left.at)))
  return { entries }
}

/**
 * Serve GET /ssh-remote/known-hosts/pending. Read-only: it reports the
 * fingerprints a check refused, and the only ways to act on them stay the
 * existing confirm/forget routes.
 */
export async function handleKnownHostsPending({ store, pool, log } = {}, req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
  try {
    const report = buildPendingHostKeyReport({ store, pool })
    return sendJson(res, 200, { ok: true, entries: report.entries })
  } catch (error) {
    log?.('warn', redactText(`[ssh] known-hosts pending read failed: ${errorText(error)}`, { store }))
    return sendRedactedError(res, 400, error, { store })
  }
}

function forgetHostKeyFor(pool) {
  if (typeof pool?.forgetHostKey === 'function') return (host) => pool.forgetHostKey(host)
  if (typeof pool?.ssh?.forgetHostKey === 'function') return (host) => pool.ssh.forgetHostKey(host)
  return null
}

function closeHostFor(pool) {
  if (typeof pool?.closeHost === 'function') return (hostId) => pool.closeHost(hostId)
  if (typeof pool?.ssh?.closeHost === 'function') return (hostId) => pool.ssh.closeHost(hostId)
  return null
}

/**
 * Serve POST /ssh-remote/known-hosts/forget.
 *
 * Body `{hostKey}` (the row key from GET). Spec C.4: forget the key through
 * `SSHPool.forgetHostKey({host, port})`, then close the pooled connection of
 * every device whose line address matched, so the next connection re-confirms
 * the fingerprint. Unknown keys answer 404.
 */
export async function handleKnownHostsForget({ store, pool, log } = {}, req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
  let body = {}
  try {
    body = await readBody(req)
  } catch (error) {
    return sendRedactedError(res, 400, error, { store })
  }
  const input = readHostKeyInput(body?.hostKey ?? body?.key ?? '')
  if (input.error) return sendJson(res, 400, { ok: false, error: input.error })
  const hostKey = input.key
  const parsed = parseKnownHostKey(hostKey)
  if (!parsed) return sendJson(res, 400, { ok: false, error: 'hostKey 无效' })
  const known = await readKnownHosts(pool)
  if (!known[hostKey]) {
    return sendJson(res, 404, {
      ok: false,
      error: `没有找到这条已知主机记录（${displayHostKey(hostKey)}）`,
      code: 'known-host-not-found'
    })
  }
  const forget = forgetHostKeyFor(pool)
  if (!forget) {
    return sendJson(res, 400, { ok: false, error: 'SSH 传输不可用，无法删除主机密钥' })
  }
  const matched = devicesForHostKey(store, parsed.host, parsed.port)
  const affectedHosts = matched.map((device) => String(device.id || '')).filter(Boolean)
  let forgotten = false
  try {
    // No device id: the connection closing below is what this route owns.
    forgotten = await forget({ host: parsed.host, port: parsed.port })
  } catch (error) {
    // H-4: forgetHostKey awaits persistKnownHosts(), so an fs failure names
    // `<store.root>/known_hosts.json`; mask it before it reaches the body/log.
    log?.('warn', redactText(`[ssh] forget host key failed for ${displayHostKey(hostKey)}: ${errorText(error)}`, { store }))
    return sendRedactedError(res, 400, error, { store })
  }
  if (!forgotten) {
    return sendJson(res, 404, {
      ok: false,
      error: `没有找到这条已知主机记录（${displayHostKey(hostKey)}）`,
      code: 'known-host-not-found'
    })
  }
  const close = closeHostFor(pool)
  for (const id of affectedHosts) {
    try {
      close?.(id)
    } catch (error) {
      log?.('warn', redactText(`[ssh] closeHost failed after forgetting ${displayHostKey(hostKey)}: ${errorText(error)}`, { store }))
    }
  }
  log?.('info', `[ssh] host key forgotten for ${displayHostKey(hostKey)}${affectedHosts.length ? ` (devices: ${affectedHosts.join(', ')})` : ''}`)
  return sendJson(res, 200, { ok: true, forgotten: true, affectedHosts })
}

// ── fingerprint confirmation (0.6.0 B-27) ──────────────────────────────────

/** The only three host-key check modes the store knows (same list as store.js). */
export const HOST_KEY_MODES = ['accept-new', 'verify', 'off']

/** Body fields that would turn a fingerprint confirmation into a login step. */
const CREDENTIAL_FIELDS = ['password', 'passphrase', 'auth', 'secret', 'privateKey', 'privateKeyPath', 'username']

/** A device's host-key check mode, normalised to the store's default. */
export function hostKeyModeOf(device) {
  const mode = String(device?.hostKeyMode ?? '').trim()
  return HOST_KEY_MODES.includes(mode) ? mode : 'accept-new'
}

/** Credential fields a confirm request carried; empty for a clean request. */
export function credentialFieldsIn(body) {
  const found = []
  for (const field of CREDENTIAL_FIELDS) {
    const value = body?.[field]
    if (value === undefined || value === null || value === '') continue
    if (typeof value === 'object' && Object.keys(value).length === 0) continue
    found.push(field)
  }
  return found
}

/**
 * What confirming this fingerprint may do, decided only by `hostKeyMode`.
 *
 * - `accept-new`: the device trusts a first-seen key, so the stale record is
 *   dropped and the next connection remembers the key that was just accepted.
 * - `verify`: strict checking never learns a new key on its own; nothing is
 *   written, and the UI explains the one-connection switch instead.
 * - `off`: the device does not check host keys, so no record is kept at all.
 *
 * Several devices can share one address: the strictest mode wins, because
 * forgetting a record for a strict device would silently weaken it.
 */
export function hostKeyConfirmPlan(store, host, port) {
  const devices = devicesForHostKey(store, host, port)
  const modes = [...new Set(devices.map(hostKeyModeOf))]
  const mode = modes.includes('verify')
    ? 'verify'
    : modes.includes('accept-new') || modes.length === 0
      ? 'accept-new'
      : 'off'
  return {
    mode,
    // `next-connect` = the accepted key is learned by the next connection;
    // `never` = this mode does not record fingerprints.
    applyOn: mode === 'accept-new' ? 'next-connect' : 'never',
    forget: mode === 'accept-new',
    devices: devices.map((device) => ({
      id: String(device.id || ''),
      name: String(device.name || ''),
      mode: hostKeyModeOf(device)
    })),
    affectedHosts: devices.map((device) => String(device.id || '')).filter(Boolean)
  }
}

/**
 * Serve POST /ssh-remote/known-hosts/confirm.
 *
 * Body `{hostKey}` only. The answer says what the device's mode allows and
 * whether the stale record was dropped; a credential in the body is rejected
 * before anything is read or written, so this step can never store a secret.
 */
export async function handleKnownHostsConfirm({ store, pool, log } = {}, req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
  let body = {}
  try {
    body = await readBody(req)
  } catch (error) {
    return sendRedactedError(res, 400, error, { store })
  }
  const credentials = credentialFieldsIn(body)
  if (credentials.length > 0) {
    log?.('warn', `[ssh] known-hosts confirm rejected credential fields: ${credentials.join(', ')}`)
    return sendJson(res, 400, {
      ok: false,
      error: '确认主机指纹不接受密码或口令：这一步只确认指纹，登录凭据请在设备设置里修改。'
    })
  }
  const input = readHostKeyInput(body?.hostKey ?? body?.key ?? '')
  if (input.error) return sendJson(res, 400, { ok: false, error: input.error })
  const hostKey = input.key
  const parsed = parseKnownHostKey(hostKey)
  if (!parsed) return sendJson(res, 400, { ok: false, error: 'hostKey 无效' })

  const plan = hostKeyConfirmPlan(store, parsed.host, parsed.port)
  const answer = {
    ok: true,
    hostKey,
    mode: plan.mode,
    applyOn: plan.applyOn,
    recorded: false,
    forgotten: false,
    affectedHosts: plan.affectedHosts
  }
  if (!plan.forget) {
    // verify / off: the mode itself says "no fingerprint is written here".
    log?.('info', `[ssh] host key confirm for ${displayHostKey(hostKey)} recorded nothing (hostKeyMode=${plan.mode})`)
    return sendJson(res, 200, answer)
  }

  const known = await readKnownHosts(pool)
  if (!known[hostKey]) {
    return sendJson(res, 404, {
      ok: false,
      mode: plan.mode,
      error: `没有找到这条已知主机记录（${displayHostKey(hostKey)}）`,
      code: 'known-host-not-found'
    })
  }
  const forget = forgetHostKeyFor(pool)
  if (!forget) {
    return sendJson(res, 400, { ok: false, mode: plan.mode, error: 'SSH 传输不可用，无法确认主机密钥' })
  }
  let forgotten = false
  try {
    forgotten = await forget({ host: parsed.host, port: parsed.port })
  } catch (error) {
    log?.('warn', redactText(`[ssh] confirm host key failed for ${displayHostKey(hostKey)}: ${errorText(error)}`, { store }))
    return sendRedactedError(res, 400, error, { store })
  }
  if (!forgotten) {
    return sendJson(res, 404, {
      ok: false,
      mode: plan.mode,
      error: `没有找到这条已知主机记录（${displayHostKey(hostKey)}）`,
      code: 'known-host-not-found'
    })
  }
  // Same follow-up as forget: drop the pooled connection so the next attempt
  // really re-handshakes and learns the key the user just confirmed.
  const close = closeHostFor(pool)
  for (const id of plan.affectedHosts) {
    try {
      close?.(id)
    } catch (error) {
      log?.('warn', redactText(`[ssh] closeHost failed after confirming ${displayHostKey(hostKey)}: ${errorText(error)}`, { store }))
    }
  }
  log?.('info', `[ssh] host key confirmed for ${displayHostKey(hostKey)} (hostKeyMode=${plan.mode}); the next connection learns the presented key`)
  return sendJson(res, 200, { ...answer, forgotten: true })
}

/** Register the known-hosts routes. */
export function registerKnownHostsRoutes({ route, store, pool, log } = {}) {
  // Specific path first: `/known-hosts` stays behind it if matching ever widens.
  route('/ssh-remote/known-hosts/pending', (req, res) => handleKnownHostsPending({ store, pool, log }, req, res))
  route('/ssh-remote/known-hosts', (req, res) => handleKnownHostsRead({ store, pool, log }, req, res))
  route('/ssh-remote/known-hosts/forget', (req, res) => handleKnownHostsForget({ store, pool, log }, req, res))
  route('/ssh-remote/known-hosts/confirm', (req, res) => handleKnownHostsConfirm({ store, pool, log }, req, res))
}