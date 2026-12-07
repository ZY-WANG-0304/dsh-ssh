// JSON routes shared by the Web carrier (`webServer.register`) and the Desktop
// carrier (`connection.fetch.register` under /api). The client picks the prefix
// by location.protocol, exactly like dsh-remote does for dsh-app.
//
// The route bodies live in ./routes/*.js (one group per file) so no single file
// grows past a few hundred lines; this module only composes them.

import { homedir } from 'node:os'
import { errorText } from './util.js'
import { connectionRoute } from './connection-route.js'
export { connectionRoute } from './connection-route.js'
import { registerHostRoutes } from './routes/hosts.js'
import { registerHostExtraRoutes } from './routes/hosts-extra.js'
import { registerWorkspaceRoutes } from './routes/workspaces.js'
import { registerFileRoutes } from './routes/files.js'
import { registerTransferRoutes } from './routes/transfer.js'
import { registerFileExtraRoutes } from './routes/files-extra.js'
import { registerMetricsRoutes } from './routes/metrics.js'
import { registerRouteRoutes } from './routes/route-routes.js'
import { registerSshConfigRoutes } from './routes/ssh-config-routes.js'
import { registerKnownHostsRoutes } from './routes/known-hosts.js'
import { registerTerminalRoutes } from './routes/terminal.js'
import { registerForwardsRoutes } from './routes/forwards.js'
import { registerMiscRoutes } from './routes/misc.js'
import { registerPluginRoutes } from './routes/plugins.js'

export function createRoutes({
  ctx,
  store,
  pool,
  manager,
  jobs,
  bridge,
  terminal = null,
  forwards = null,
  editor = null,
  transfer = null,
  log,
  ready = Promise.resolve(),
  homeDir = homedir()
}) {
  const routes = []
  // The third argument is the exact HTTP surface a route module declares. Web
  // carrier items keep the historical "no methods" shape when the module does
  // not declare any, so old routes answer every verb exactly as before.
  const route = (path, handler, methods) => {
    const item = {
      kind: 'exact',
      path,
      handler: async (req, res) => {
        await ready
        return handler(req, res)
      }
    }
    if (Array.isArray(methods) && methods.length) item.methods = methods.map((method) => String(method).toUpperCase())
    routes.push(item)
  }

  const register = { route, ctx, store, pool, manager, jobs, bridge, terminal, forwards, editor, transfer, log, homeDir }
  // Order is significant: the carriers match a path exactly, but the broad
  // `/ssh-remote/hosts` and `/ssh-remote/ssh-config` entries must stay behind
  // the specific ones they could otherwise shadow if matching ever widens.
  registerMetricsRoutes(register)
  registerRouteRoutes(register)
  registerTerminalRoutes(register)
  registerForwardsRoutes(register)
  registerKnownHostsRoutes(register)
  registerSshConfigRoutes(register)
  registerHostRoutes(register)
  registerHostExtraRoutes(register)
  registerWorkspaceRoutes(register)
  registerFileRoutes(register)
  // 0.6.0 (W4a): `/ssh-remote/transfer/*` sits next to the file panel it starts
  // from; the four transfer paths share no prefix with the `/files/*` group, so
  // the order between them is documentation rather than precedence.
  registerTransferRoutes(register)
  registerFileExtraRoutes(register)
  registerPluginRoutes(register)
  registerMiscRoutes(register)

  return routes
}

export function registerTransports(ctx, routes, log = () => {}) {
  const disposers = []
  try {
    ctx.inject(['webServer'], (inner) => {
      const server = inner.get('webServer')
      const own = routes.map((item) => server.register(item))
      disposers.push(...own)
    })
  } catch (error) {
    log('warn', `[ssh-remote] webServer unavailable: ${errorText(error)}`)
  }
  try {
    ctx.inject(['connection'], (inner) => {
      const connection = inner.get('connection')
      if (!connection?.fetch || typeof connection.fetch.register !== 'function') return
      for (const item of routes) disposers.push(connection.fetch.register(connectionRoute(item)))
    })
  } catch (error) {
    log('warn', `[ssh-remote] connection carrier unavailable: ${errorText(error)}`)
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // ignore
      }
    }
  }
}
