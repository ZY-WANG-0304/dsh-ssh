// Hot-reload this plugin inside the running DeepSeek Harness app.
//
// The plugin-manager RPC can swap a plugin in-process: disable it, wait for the
// fiber to unload, enable it again, then wait for the new fiber to report active.
// No app restart, and no bridge attachments survive the swap, so reopen remote
// chats afterwards.
//
//   node scripts/reload.mjs [--dry-run] [--base http://127.0.0.1:50502] [--id @looooong/dsh-ssh]
//
// Base discovery, in order: `--base`, `$DSH_BASE`, `$DSH_WEB_URL` (the URL the
// running app advertises for its Web GUI), then the legacy default
// `http://127.0.0.1:3082` from before the port moved. The default used to be the
// only choice, so `npm run reload` failed with a bare `fetch failed` against a
// port nothing listens on; the script now probes the candidates and either picks
// the live host or says which URL it tried and why each one is unusable.
//
// One limitation worth knowing before trusting this script: a packaged DSH
// Desktop host refuses *all* uncredentialed HTTP requests, including `GET /`, with
// `403 Browser access is disabled` until the user turns on "open in browser"
// (preferences.browserAccess). The permit header carries a random per-generation
// token that only the Electron renderer holds, so a Node script cannot forge it.
// The failure message below names both ways out instead of suggesting the plugin
// is missing (reload-dead, audit P2). `--dry-run` performs discovery and reads the
// current plugin state, but never sends a state-changing RPC.
//
// Exits non-zero when the plugin does not come back active. The plugin's own
// `/api/ssh-remote/*` routes are served through the app renderer's fetch
// carrier, so they cannot be probed from Node here; `fiberPhase` is the signal.
import process from 'node:process'

const USAGE = `Hot-reload the plugin in a running DSH app (disable -> unload -> enable -> active).

Usage:
  node scripts/reload.mjs [options]

Options:
  --base <url>   DSH Web GUI origin, e.g. http://127.0.0.1:50502
                 (default: $DSH_BASE, then $DSH_WEB_URL, then ${'http://127.0.0.1:3082'})
  --id <id>      plugin id or include: id (default: @looooong/dsh-ssh)
  --dry-run      discover the host and print the plugin state; send no toggle
  -h, --help     print this help

Exit code: 0 when the plugin is active (or --dry-run printed its state),
non-zero when the host is unreachable, the RPC is refused, or the plugin does
not come back active.`

const LEGACY_BASE = 'http://127.0.0.1:3082'
const PROBE_TIMEOUT_MS = 2500
const RPC_TIMEOUT_MS = 20000

function parseArgs(argv) {
  const options = { base: null, id: '@looooong/dsh-ssh', dryRun: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '-h' || arg === '--help') options.help = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--base') options.base = argv[++index]
    else if (arg === '--id') options.id = argv[++index]
    else if (arg.startsWith('--base=')) options.base = arg.slice('--base='.length)
    else if (arg.startsWith('--id=')) options.id = arg.slice('--id='.length)
    else throw new Error(`unknown argument ${JSON.stringify(arg)} (try --help)`)
  }
  if (!options.help && options.base !== null && !options.base) throw new Error('--base needs a URL')
  return options
}

function normalizeBase(value) {
  return String(value).replace(/\/+$/u, '')
}

/** Human-readable cause for a failed fetch (Node wraps the useful part in `cause`). */
function networkCause(error) {
  const code = error?.cause?.code || error?.code
  if (code === 'ECONNREFUSED') return 'connection refused (nothing listening on that port)'
  if (code === 'ECONNRESET') return 'connection reset'
  if (code === 'ENOTFOUND') return 'host name not found'
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return `timed out after ${PROBE_TIMEOUT_MS} ms`
  return error?.cause?.message || error?.message || String(error)
}

/** Candidates in preference order, each with where it came from. */
function baseCandidates(explicitBase) {
  if (explicitBase) return [{ base: normalizeBase(explicitBase), source: '--base' }]
  const candidates = []
  if (process.env.DSH_BASE) candidates.push({ base: normalizeBase(process.env.DSH_BASE), source: '$DSH_BASE' })
  if (process.env.DSH_WEB_URL) candidates.push({ base: normalizeBase(process.env.DSH_WEB_URL), source: '$DSH_WEB_URL' })
  candidates.push({ base: LEGACY_BASE, source: 'legacy default' })
  const seen = new Set()
  return candidates.filter(({ base }) => !seen.has(base) && seen.add(base))
}

/**
 * Probe one origin. Any HTTP response means a DSH host is listening; the status
 * is kept so a refusal (403 browser-access) can be explained instead of being
 * mistaken for a dead port.
 */
async function probe(candidate) {
  try {
    const response = await fetch(`${candidate.base}/`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS)
    })
    const body = (await response.text()).slice(0, 300)
    return { ...candidate, live: true, status: response.status, body }
  } catch (error) {
    return { ...candidate, live: false, error: networkCause(error) }
  }
}

async function discoverBase(explicitBase) {
  const candidates = baseCandidates(explicitBase)
  const probed = []
  for (const candidate of candidates) probed.push(await probe(candidate))
  const live = probed.find((item) => item.live)
  if (live) {
    if (live.status === 403 && /browser access is disabled/iu.test(live.body)) {
      throw new Error(formatBrowserAccessRefusal(live))
    }
    return live
  }
  const tried = probed.map((item) => `  ${item.base} (${item.source}): ${item.error}`).join('\n')
  throw new Error(
    `no DSH host answered. Tried:\n${tried}\n` +
      'Start the DSH app, or pass --base <url> / set $DSH_WEB_URL to the URL the app advertises for its Web GUI.'
  )
}

function formatBrowserAccessRefusal(probeResult) {
  return [
    `found a DSH host at ${probeResult.base} (${probeResult.source}) but it refused every request: HTTP ${probeResult.status} ${JSON.stringify(probeResult.body.slice(0, 80))}.`,
    'This build disables uncredentialed HTTP access (preferences.browserAccess=false): every route, including GET /, requires the per-generation renderer token that only the Electron window holds, so a Node script cannot send the plugin-manager RPC.',
    'Pick one:',
    `  1. enable browser access in the DSH app settings (Desktop settings -> open in browser), then re-run: node scripts/reload.mjs --base ${probeResult.base}`,
    '  2. reload from inside the app: disable and re-enable the plugin in the plugin manager UI (the same two RPCs this script sends),',
    '  3. restart the app (the plugin will pick up the new build on start).'
  ].join('\n')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(USAGE)
    return
  }

  const pluginId = String(options.id)
const entryId = pluginId.startsWith('include:') ? pluginId : `include:${pluginId}`

const host = await discoverBase(options.base)
const base = host.base
console.log(`reload: host ${base} (from ${host.source}, HTTP ${host.status})`)

async function rpc(method, payload) {
  let response
  try {
    response = await fetch(`${base}/api/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: `${method}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        method,
        payload: { args: payload }
      }),
      signal: AbortSignal.timeout(RPC_TIMEOUT_MS)
    })
  } catch (error) {
    throw new Error(`${method}: cannot reach ${base} (${networkCause(error)}); pass --base or set DSH_WEB_URL`)
  }
  const text = await response.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  if (!response.ok || body?.result?.ok === false) {
    const detail = body === undefined ? text.slice(0, 300) : JSON.stringify(body).slice(0, 400)
    if (response.status === 403 && /browser access is disabled/iu.test(text)) {
      throw new Error(formatBrowserAccessRefusal({ ...host, status: response.status, body: text }))
    }
    throw new Error(`${method} failed: HTTP ${response.status} ${detail}`)
  }
  return body.result?.value
}

async function entry() {
  const list = await rpc('pluginManager/listPlugins', {})
  return list.find((plugin) => plugin.entryId === entryId || plugin.moduleName === pluginId)
}

async function setEnabled(enabled) {
  const value = await rpc('pluginManager/setPluginEnabled', { id: entryId, enabled })
  return value?.application || value
}

async function waitFor(predicate, { timeoutMs = 30000, intervalMs = 500, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    try {
      last = await predicate()
      if (last) return last
    } catch (error) {
      last = error
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`timed out waiting for ${label} (last: ${last instanceof Error ? last.message : JSON.stringify(last)})`)
}

const before = await entry()
if (!before) {
  throw new Error(
    `${entryId} is not installed in this host. If the DSH app runs a different profile, check ` +
      'which profile it loads; this script only reloads plugins the running host reports.'
  )
}
console.log(`reload: ${entryId} before: enabled=${before.enabled} phase=${before.fiberPhase}`)

  if (options.dryRun) {
    const plan = before.enabled ? 'disable -> wait for unload -> enable -> wait for active' : 'enable -> wait for active'
    console.log(`reload: --dry-run, no toggle sent; would run: ${plan}`)
    return
  }

// Toggling in try/finally: an interrupted reload must not leave the plugin off.
let reloaded = false
try {
  const off = await setEnabled(false)
  console.log(`reload: disable -> ${off}`)
  await waitFor(async () => {
    const plugin = await entry()
    return !plugin || plugin.enabled === false
  }, { label: 'plugin disabled' })
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const on = await setEnabled(true)
  console.log(`reload: enable -> ${on}`)
  const active = await waitFor(async () => {
    const plugin = await entry()
    return plugin && plugin.enabled && plugin.fiberPhase === 'active' ? plugin : null
  }, { label: 'plugin active' })
  console.log(`reload: ${entryId} active`)
  reloaded = true
} finally {
  if (!reloaded) {
    const plugin = await entry().catch(() => null)
    if (plugin && !plugin.enabled) {
      console.error('reload: left disabled, re-enabling')
      await setEnabled(true).catch((error) => console.error(`reload: re-enable failed: ${error.message}`))
    }
  }
}
}

try {
  await main()
} catch (error) {
  console.error(`reload: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
