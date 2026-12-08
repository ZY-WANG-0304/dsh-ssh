// Port-forward routes (spec F.3): list / action / ports. The wire shapes are
// exact; the runtime lives in ForwarderPool (lib/forwards.js) and this module
// is the only place that persists rules to `host.forwards`.
//
//   GET  /ssh-remote/forwards?hostId=
//        -> {ok, forwards:[{id,hostId,direction,localPort,remoteHost,
//             remotePort,autoStart,label,state,boundPort,error,errorCode,createdAt}]}
//   POST /ssh-remote/forwards/action {op,hostId,id?,patch?}
//        -> {ok, forward, forwards}
//   GET  /ssh-remote/forwards/ports?hostId=&direction=both|local|remote
//        -> {ok, remote:[{port,address,process?}], local:[...], scannedAt}
//           plus `error` when a scan failed (never a thrown 5xx).
//
// `add` never starts the rule (the UI shows a 开始 button); `update` restarts a
// running rule only when a runtime-affecting field changed, so toggling
// `autoStart` cannot interrupt a live tunnel. Failures from the pool pass
// through untouched: `route-none`/`route-all-failed`/`terminal-offline` from the
// SSH transport, `forward-bind-failed` for local binds, `forward-remote-denied`
// for remote binds.
//
// `lastActive` (F.5) is the only evidence persisted about runtime: a new rule
// starts with `''`, the pool writes it on a successful start and clears it on a
// real stop, and `autostart` restores only rules whose marker is set (rules
// from 0.4.1 have no field and are restored once, as before). GET also asks the
// pool to re-confirm `-R` listeners after a transport upgrade; that path never
// writes the marker.
import { randomId, nowIso, errorText, redactText } from '../util.js'
import { readBody, redactError, sendError, sendJson } from './support.js'
import { sendRedactedError } from './transfer.js'

const PREFIX = '/ssh-remote/forwards'
const MAX_LABEL = 64
const DIRECTIONS = new Set(['local', 'remote'])
const OPS = new Set(['add', 'update', 'remove', 'start', 'stop', 'autostart'])
/** Fields whose change means the tunnel must be rebuilt. */
const RUNTIME_FIELDS = Object.freeze(['direction', 'localPort', 'remoteHost', 'remotePort'])
const PORT_SCAN_DIRECTIONS = new Set(['both', 'local', 'remote'])

function methodNotAllowed(res) {
  return sendJson(res, 405, { ok: false, error: 'method not allowed' })
}

function directionValue(value) {
  const direction = String(value || 'local')
  if (!DIRECTIONS.has(direction)) throw new Error('direction 只能是 local 或 remote')
  return direction
}

function localPortValue(value, { allowZero = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (allowZero) return 0
    throw new Error('缺少本机端口 localPort')
  }
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0 || number > 65535) {
    throw new Error('本机端口必须是 0–65535 之间的整数')
  }
  if (!allowZero && number === 0) throw new Error('本机端口必须在 1–65535 之间')
  return number
}

function remotePortValue(value) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1 || number > 65535) {
    throw new Error('远端端口必须在 1–65535 之间')
  }
  return number
}

function remoteHostValue(value) {
  const text = String(value ?? '').trim() || '127.0.0.1'
  if (text.length > 255) throw new Error('远端地址最长 255 个字符')
  if (/\s/u.test(text)) throw new Error('远端地址不能包含空格')
  if (!/^[[\]A-Za-z0-9._:%-]+$/u.test(text)) throw new Error('远端地址只支持 IPv4/IPv6 字面量或主机名')
  return text
}

function labelValue(value) {
  const text = String(value ?? '').trim()
  if ([...text].length > MAX_LABEL) throw new Error(`标签最多 ${MAX_LABEL} 个字符`)
  return text
}

/**
 * Validate a full rule patch (add). `direction` defaults to 'local' like the
 * form's initial tab; every other field has the default the spec names.
 */
function ruleFromPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('缺少规则内容 patch')
  const direction = directionValue(patch.direction)
  const localPort = localPortValue(patch.localPort, { allowZero: direction !== 'remote' })
  if (direction === 'remote' && localPort === 0) throw new Error('远端转发需要填写本机服务端口')
  return {
    direction,
    localPort,
    remotePort: remotePortValue(patch.remotePort),
    remoteHost: remoteHostValue(patch.remoteHost),
    label: labelValue(patch.label),
    autoStart: patch.autoStart === true
  }
}

/** Merge a (possibly partial) patch over an existing rule and re-validate. */
function mergeRule(existing, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('缺少规则内容 patch')
  const next = { ...existing }
  if ('direction' in patch) next.direction = directionValue(patch.direction)
  if ('localPort' in patch) next.localPort = localPortValue(patch.localPort, { allowZero: next.direction !== 'remote' })
  if ('remotePort' in patch) next.remotePort = remotePortValue(patch.remotePort)
  if ('remoteHost' in patch) next.remoteHost = remoteHostValue(patch.remoteHost)
  if ('label' in patch) next.label = labelValue(patch.label)
  if ('autoStart' in patch) next.autoStart = patch.autoStart === true
  if (next.direction === 'remote' && Number(next.localPort) <= 0) throw new Error('远端转发需要填写本机服务端口')
  if (next.direction === 'local' && Number(next.remotePort) <= 0) throw new Error('本机转发需要填写远端端口')
  return next
}

function affectsRuntime(patch) {
  return RUNTIME_FIELDS.some((field) => field in patch)
}

function rulesOf(host) {
  return Array.isArray(host?.forwards) ? host.forwards : []
}

function findRule(host, id) {
  const ruleId = String(id || '')
  return rulesOf(host).find((rule) => String(rule?.id || '') === ruleId) || null
}

/**
 * @param {object} options
 * @param {object} options.forwards ForwarderPool instance (required)
 * @param {object} options.store    store with host()/patchHost() (required)
 * @returns {Array<{kind:'exact', path:string, methods:string[], handler:Function}>}
 */
export function createForwardsRoutes({ forwards, store, log = () => {} } = {}) {
  if (!forwards || typeof forwards.list !== 'function' || typeof forwards.start !== 'function') {
    throw new Error('dsh-ssh-remote: expected a ForwarderPool for the forwards routes')
  }
  if (!store || typeof store.host !== 'function' || typeof store.patchHost !== 'function') {
    throw new Error('dsh-ssh-remote: the forwards routes need the store')
  }

  function rows(host) {
    try {
      return forwards.list(host)
    } catch (error) {
      log('warn', redactText(`[forward] 列出转发规则失败: ${errorText(error)}`, { store }))
      return []
    }
  }

  function currentHost(host) {
    return store.host(host.id) || host
  }

  function rowFor(host, id) {
    return rows(host).find((row) => String(row.id) === String(id || '')) || null
  }

  function requireHost(hostId) {
    const id = String(hostId || '').trim()
    if (!id) throw new Error('缺少设备参数 hostId')
    const host = store.host(id)
    if (!host) throw new Error('设备不存在')
    return host
  }

  function respondAction(res, host, forward) {
    return sendJson(res, 200, { ok: true, forward: forward || null, forwards: rows(currentHost(host)) })
  }

  const guarded = (run) => async (req, res) => {
    try {
      return await run(req, res)
    } catch (error) {
      // H-4: store.patchHost() failures name `<store.root>/state.json`, and a
      // transport failure can carry this machine's key path; mask the readable
      // half of the 400 body.
      return sendRedactedError(res, 400, error, { store })
    }
  }

  const routes = [
    {
      path: `${PREFIX}/ports`,
      methods: ['GET'],
      handler: guarded(async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        const url = new URL(req.url || '/', 'http://localhost')
        const host = requireHost(url.searchParams.get('hostId'))
        const rawDirection = String(url.searchParams.get('direction') || 'both')
        const direction = PORT_SCAN_DIRECTIONS.has(rawDirection) ? rawDirection : 'both'
        let result
        try {
          result = await forwards.discover(host, { direction })
        } catch (error) {
          // F.3: a failed scan is data, not an HTTP failure. H-4: it is still a
          // user-visible 200 body, so the reason is masked like any failure text
          // (a connect/key failure can name this machine's private key).
          result = { remote: [], local: [], scannedAt: nowIso(), error: redactText(errorText(error), { store }) }
        }
        const payload = {
          ok: true,
          remote: Array.isArray(result.remote) ? result.remote : [],
          local: Array.isArray(result.local) ? result.local : [],
          scannedAt: String(result.scannedAt || nowIso())
        }
        if (result.error) payload.error = String(result.error)
        return sendJson(res, 200, payload)
      })
    },
    {
      path: `${PREFIX}/action`,
      methods: ['POST'],
      handler: guarded(async (req, res) => {
        if (req.method !== 'POST') return methodNotAllowed(res)
        const body = await readBody(req)
        const op = String(body.op || '')
        if (!OPS.has(op)) throw new Error(`未知操作 ${op || '(空缺)'}`)
        const host = requireHost(body.hostId)

        if (op === 'autostart') {
          const started = await forwards.startAll(host, { autoOnly: true })
          return respondAction(res, host, started[0] || null)
        }

        if (op === 'add') {
          const rule = { id: randomId('fwd'), ...ruleFromPatch(body.patch), createdAt: nowIso(), lastActive: '' }
          const next = [...rulesOf(host), rule]
          await store.patchHost(host.id, { forwards: next })
          const updated = currentHost({ ...host, forwards: next })
          return respondAction(res, updated, rowFor(updated, rule.id))
        }

        const id = String(body.id || '').trim()
        if (!id) throw new Error('缺少规则 id')
        const existing = findRule(host, id)
        if (!existing) throw new Error('端口转发规则不存在')

        if (op === 'start') {
          try {
            const row = await forwards.start(host, existing)
            return respondAction(res, host, row)
          } catch (error) {
            // H-4: the reply keeps its row snapshot extras (frozen wire shape)
            // while the readable half of the reason is masked.
            return sendError(res, 400, redactError(error, { store }), {
              forward: rowFor(host, id),
              forwards: rows(currentHost(host))
            })
          }
        }

        if (op === 'stop') {
          const row = await forwards.stop(host, existing)
          return respondAction(res, host, row)
        }

        if (op === 'remove') {
          await forwards.stop(host, existing)
          const next = rulesOf(host).filter((rule) => String(rule?.id || '') !== id)
          await store.patchHost(host.id, { forwards: next })
          const removed = forwards.describe(host.id, existing)
          return sendJson(res, 200, {
            ok: true,
            forward: { ...removed, state: 'stopped', boundPort: null, error: '', errorCode: '' },
            forwards: rows(currentHost({ ...host, forwards: next }))
          })
        }

        // op === 'update'
        const patch = body.patch && typeof body.patch === 'object' && !Array.isArray(body.patch) ? body.patch : {}
        const merged = mergeRule(existing, patch)
        const wasRunning = forwards.isRunning(host.id, id)
        // Only bounce a live tunnel when a field the tunnel depends on changed;
        // renaming/labelling or toggling autoStart must not interrupt traffic.
        const bounce = wasRunning && affectsRuntime(patch)
        if (bounce) await forwards.stop(host, existing)
        const next = rulesOf(host).map((rule) => (String(rule?.id || '') === id ? merged : rule))
        try {
          await store.patchHost(host.id, { forwards: next })
        } catch (error) {
          // The rule was live; put the old definition back rather than leave a
          // tunnel down because the state file could not be written.
          if (bounce) {
            try {
              await forwards.start(host, existing)
            } catch {
              // reported through the store error below
            }
          }
          throw error
        }
        const updated = currentHost({ ...host, forwards: next })
        if (bounce) {
          try {
            const row = await forwards.start(updated, merged)
            return respondAction(res, updated, row)
          } catch (error) {
            return sendError(res, 400, redactError(error, { store }), {
              forward: rowFor(updated, id),
              forwards: rows(updated)
            })
          }
        }
        return respondAction(res, updated, rowFor(updated, id))
      })
    },
    {
      path: PREFIX,
      methods: ['GET'],
      handler: guarded(async (req, res) => {
        if (req.method !== 'GET') return methodNotAllowed(res)
        const url = new URL(req.url || '/', 'http://localhost')
        const host = requireHost(url.searchParams.get('hostId'))
        // F.2/F.5: an upgraded transport loses the remote listeners, so the poll
        // that refreshes the pane is also the cheap moment to re-confirm them.
        // A failure here is already reflected in the row's lastActive-free error
        // state; it must not turn the list request into a 400.
        if (typeof forwards.reconcile === 'function') {
          try {
            await forwards.reconcile(host)
          } catch (error) {
            log('warn', redactText(`[forward] 重新确认 ${host?.name || host?.id || '设备'} 的转发失败: ${errorText(error)}`, { store }))
          }
        }
        return sendJson(res, 200, { ok: true, forwards: rows(host) })
      })
    }
  ]
  return routes.map(({ path, methods, handler }) => ({ kind: 'exact', path, methods, handler }))
}

/** Drop-in adapter for the existing `registerXxxRoutes({ route, ... })` style. */
export function registerForwardsRoutes(register = {}) {
  const routes = createForwardsRoutes(register)
  if (typeof register.route === 'function') {
    for (const item of routes) register.route(item.path, item.handler, item.methods)
  }
  return routes
}