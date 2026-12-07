// AUTO-GENERATED from lib/util.js by scripts/vendor-packages.mjs - do not edit by hand.
// Small, dependency-free helpers shared by the host plugin and its test harness.

import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { posix as remotePath } from 'node:path'

/** Quote one value for a POSIX shell (single-quote form, safe for any bytes). */
export function shq(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`
}

/** Quote a path for a POSIX shell. */
export function q(path) {
  return shq(path)
}

/** Join remote POSIX paths without turning a leading `~` into an absolute path. */
export function joinRemote(...parts) {
  const cleaned = parts.filter((part) => part != null && part !== '')
  if (cleaned.length === 0) return '.'
  if (cleaned[0].startsWith('~/') || cleaned[0] === '~') {
    return `~/${remotePath.normalize(cleaned.join('/').slice(2))}`
  }
  return remotePath.normalize(cleaned.join('/'))
}

/** A filesystem-safe id fragment. */
export function safeId(value, fallback = 'ws') {
  const text = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 40)
  return text || fallback
}

export function randomId(prefix = 'ws') {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

export function nowIso() {
  return new Date().toISOString()
}

/** Parse a `node -v` / `v22.23.2` string into [major, minor, patch]. */
export function parseNodeVersion(text) {
  const match = String(text ?? '').match(/v?(\d+)\.(\d+)\.(\d+)/u)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function nodeVersionAtLeast(text, major) {
  const parsed = parseNodeVersion(text)
  return parsed != null && parsed[0] >= major
}

/** Last N lines of a text blob, without the trailing newline noise. */
export function tailLines(text, lines = 120) {
  const rows = String(text ?? '').replace(/\r\n/gu, '\n').split('\n')
  while (rows.length > 0 && rows[rows.length - 1] === '') rows.pop()
  return rows.slice(-Math.max(1, lines)).join('\n')
}

/** One line of a possibly multi-line command output. */
export function firstLine(text) {
  return String(text ?? '').split(/\r?\n/u)[0].trim()
}

/** The single poll-interval range used by the settings API and the poller. */
export function clampPollInterval(value, fallback = 5000) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(60000, Math.max(2000, Math.round(number)))
}

/** Replace a home prefix with `~` for display. */
export function displayRemotePath(path, home) {
  const value = String(path ?? '')
  if (!home) return value
  if (value === home) return '~'
  if (value.startsWith(`${home}/`)) return `~${value.slice(home.length)}`
  return value
}

/** Turn arbitrary errors into a useful one-line message. */
export function errorText(error) {
  if (error instanceof Error) return error.message || String(error)
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/** Only keep JSON-friendly bytes: strips ANSI color escapes from logs. */
export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/gu, '')
}

// ---------------------------------------------------------------------------
// Redaction (0.6.0, BACKLOG B-25 + B-14)
//
// One pair of helpers for every string that leaves this process: the plugin
// log, an error body a route returns, the diagnostics report a user copies into
// a bug report, and `/ssh-remote/health`. Two classes get masked:
//
//   - this machine's layout: the store root, every anchor path, any `anchors/`
//     segment, the local home directory, a Windows drive path, a UNC path;
//   - credentials: URL userinfo that carries a password, `Bearer <token>`, and
//     `token=`/`password=` style assignments.
//
// What must NOT change: version numbers, ordinary `http(s)://host/path` URLs,
// error codes/stages, and command samples that only name remote paths. Two
// mechanisms keep the other machine intact -- a keep-list
// (`workspaces[].remotePath`, `hosts[].defaultPath`, plus whatever the caller
// passes) is parked before the local rules run, and every local rule is
// boundary-anchored, so `<root>-backup` is not `<root>`.
// ---------------------------------------------------------------------------

/** Left where this machine's layout was. */
export const REDACTED_PATH = '[local path]'

/** Left where a credential was. */
export const REDACTED_SECRET = '[redacted]'

/**
 * The trailing run of a path: stops at whitespace, quotes, shell separators and
 * brackets. `:`/`>`/`|`/`*` stop it too, so a drive letter or a redirect cannot
 * swallow the text after a path.
 */
const PATH_RUN = "[^\\s'\"`;,:)}\\]>|*]+"

/** `.../anchors/<id>`, absolute or relative, either separator. */
const ANCHOR_SEGMENT = /(?:[a-z]:[\\/]|\/)[^\s'";,]*?[\\/]anchors[\\/][^\s'";,]+|\banchors[\\/][^\s'";,]+/giu

/**
 * A Windows drive path (`C:\Users\...`, `D:/work`). The lookbehind is what keeps
 * it off URLs: `https://` ends in `s:/`, and that `s` is a word character, so no
 * drive is seen there.
 */
const DRIVE_PATH = /(?<![A-Za-z0-9_.+-])[A-Za-z]:[\\/][^\s'";,)\]}]*/gu

/** A UNC path (`\\fileserver\share\report.txt`). */
const UNC_PATH = /\\\\[^\s'";,)\]}:>|*]+/gu

/** `Bearer <token>`, any case: the token value is the secret, the scheme reads. */
const BEARER_TOKEN = /\b(bearer)\s+[A-Za-z0-9._~+/=-]+/giu

/**
 * `token=...` / `"password": "..."` / `secret: ...`: the name is kept so the
 * line still reads, the value is replaced.
 */
const SECRET_ASSIGNMENT = /(\b(?:access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|token|password|passwd|passphrase|secret)\b"?\s*[=:]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s'";,)\]}\]]+)/giu

/**
 * URL userinfo that carries a password (`scheme://user:secret@host`). A bare
 * `scheme://user@host` is kept: the username is how a user recognises the host
 * and is not the credential this rule exists to stop.
 */
const URL_CREDENTIAL = /(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/@]*:[^\s/@]*)@/giu

const REGEX_SPECIALS = /[.*+?^${}()|[\]\\]/gu

/** The internal spelling of a path field; it never travels on a payload. */
const INTERNAL_PATH_KEY = /^nativePath$/iu

/** Escape one path and let either separator spell it. */
function escapePath(path) {
  return path
    .split(/[\\/]+/u)
    .map((part) => part.replace(REGEX_SPECIALS, '\\$&'))
    .join('[\\\\/]')
}

/** Compare spellings the way the platform does: `/` vs `\`, case on Windows. */
function normalizeSpelling(text) {
  const slashed = String(text).replace(/\\/gu, '/')
  return process.platform === 'win32' ? slashed.toLowerCase() : slashed
}

function uniqueLongestFirst(values) {
  const seen = new Set()
  const sorted = []
  for (const value of [...values].sort((a, b) => b.length - a.length)) {
    const spelling = normalizeSpelling(value)
    if (seen.has(spelling)) continue
    seen.add(spelling)
    sorted.push(value)
  }
  return sorted
}

/** Mask one local root, either separator, together with the tail that follows it. */
function maskKnownPath(text, path) {
  // Spec S.8 boundary: a *prefix* of the root (`<root>-backup`) is a different
  // path. The lookahead keeps that behaviour while still masking `<root>/x`.
  const pattern = new RegExp(`${escapePath(path)}(?:[\\\\/]${PATH_RUN})?(?=$|[\\s'";,:)}\\]])`, 'giu')
  return text.replace(pattern, REDACTED_PATH)
}

function parkToken(index) {
  return `\u0000${index}\u0000`
}

/**
 * Park one remote path so the local rules cannot mistake it for this machine's
 * layout. Returns `null` when the text does not spell it at all.
 */
function parkRemotePath(text, path, token) {
  const literal = path.replace(REGEX_SPECIALS, '\\$&')
  const pattern = new RegExp(`(?<![A-Za-z0-9_.\\\\/-])${literal}(?![A-Za-z0-9_.-])`, 'gu')
  const next = text.replace(pattern, token)
  return next === text ? null : next
}

/**
 * Normalise the optional second argument. It is either the 0.5.x call shape
 * (the RemoteStore itself) or `{ store, paths, keep, home }` for callers with
 * more evidence than the store carries.
 */
function redactionPlan(context) {
  const source = context && typeof context === 'object' ? context : {}
  const store = source.store && typeof source.store === 'object' ? source.store : source
  const workspaces = Array.isArray(store.workspaces) ? store.workspaces.filter((row) => row && typeof row === 'object') : []
  const hosts = Array.isArray(store.hosts) ? store.hosts.filter((row) => row && typeof row === 'object') : []

  const local = []
  const addLocal = (value) => {
    if (typeof value === 'string' && value.length > 1) local.push(value)
  }
  addLocal(store.root)
  for (const path of Array.isArray(source.paths) ? source.paths : []) addLocal(path)
  for (const workspace of workspaces) addLocal(workspace.nativePath)
  // The local home is this machine's layout too: an fs error names it even when
  // the store lives elsewhere. `home: false` opts out (a purely synthetic test).
  if (source.home !== false) addLocal(typeof source.home === 'string' ? source.home : homedir())
  const localSpellings = uniqueLongestFirst(local).map((path) => normalizeSpelling(path).replace(/\/+$/u, ''))

  const keep = []
  const addKeep = (value) => {
    if (typeof value !== 'string' || value.length < 2 || keep.includes(value)) return
    const spelling = normalizeSpelling(value)
    // A "remote" path that really sits under a local root is not the other
    // machine: keeping it would be the leak this function exists to stop.
    if (localSpellings.some((root) => spelling === root || spelling.startsWith(`${root}/`))) return
    keep.push(value)
  }
  for (const value of Array.isArray(source.keep) ? source.keep : []) addKeep(value)
  for (const workspace of workspaces) addKeep(workspace.remotePath)
  for (const host of hosts) addKeep(host.defaultPath)
  return { local: uniqueLongestFirst(local), keep: uniqueLongestFirst(keep) }
}

/**
 * Mask this machine's layout and credentials in one string. Unknown shapes and
 * ordinary prose are returned unchanged.
 *
 * @param {unknown} value
 * @param {object} [context] a RemoteStore (0.5.x call shape) or
 *   `{ store, paths, keep, home }`
 * @returns {string}
 */
export function redactText(value, context) {
  let text = String(value ?? '')
  if (!text) return text
  const plan = redactionPlan(context)

  const parked = []
  for (const path of plan.keep) {
    const next = parkRemotePath(text, path, parkToken(parked.length))
    if (next === null) continue
    parked.push(path)
    text = next
  }

  text = text
    .replace(URL_CREDENTIAL, `$1${REDACTED_SECRET}@`)
    .replace(BEARER_TOKEN, `$1 ${REDACTED_SECRET}`)
    .replace(SECRET_ASSIGNMENT, `$1${REDACTED_SECRET}`)

  for (const path of plan.local) text = maskKnownPath(text, path)
  text = text
    .replace(ANCHOR_SEGMENT, REDACTED_PATH)
    .replace(DRIVE_PATH, REDACTED_PATH)
    .replace(UNC_PATH, REDACTED_PATH)

  for (const [index, path] of parked.entries()) text = text.split(parkToken(index)).join(path)
  return text
}

/**
 * `redactText` over a JSON-ish value. Object keys named `nativePath` are
 * dropped: that spelling is this machine's layout by definition, so no
 * user-visible payload may carry it (spec S.8).
 */
export function redactValue(value, context) {
  if (typeof value === 'string') return redactText(value, context)
  if (Array.isArray(value)) return value.map((item) => redactValue(item, context))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (INTERNAL_PATH_KEY.test(key)) continue
      out[key] = redactValue(item, context)
    }
    return out
  }
  return value
}
