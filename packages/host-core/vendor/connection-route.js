// AUTO-GENERATED from lib/connection-route.js by scripts/vendor-packages.mjs - do not edit by hand.
// Carrier-neutral adapter for the Desktop connection transport.
import { Readable } from 'node:stream'
import { MAX_BODY_BYTES } from './http-constants.js'

export function connectionRoute(route) {
  if (!route.path.startsWith('/ssh-remote/')) {
    throw new Error('dsh-ssh-remote: expected a plugin route under /ssh-remote/')
  }
  return {
    path: `/api${route.path}`,
    // The web carrier registers whatever the route declares; the desktop
    // carrier must serve the same surface, or a route that grows a new verb
    // works in the browser and silently 404s in the app.
    methods: route.methods || ['GET', 'POST'],
    requestBody: 'buffered',
    async fetch(request) {
      const chunks = []
      let size = 0
      const reader = request.body?.getReader()
      try {
        if (reader) {
          while (true) {
            request.signal.throwIfAborted()
            const { done, value } = await reader.read()
            if (done) break
            size += value.byteLength
            if (size > MAX_BODY_BYTES) {
              await reader.cancel()
              return Response.json({ ok: false, error: 'request body too large' }, { status: 413 })
            }
            chunks.push(Buffer.from(value))
          }
        }
      } finally {
        reader?.releaseLock()
      }
      request.signal.throwIfAborted()
      const url = new URL(request.url)
      const req = Readable.from(size ? [Buffer.concat(chunks, size)] : [])
      req.method = request.method
      req.url = `${route.path}${url.search}`
      // A long-poll handler (terminal read) parks until output or `close` on the
      // request. The web carrier emits close when the socket goes away, but the
      // desktop carrier only reports it through the AbortSignal and a parked
      // handler never reads the body stream -- so bridge the signal to
      // destroy() and detach the listener once the handler settles.
      const signal = request.signal
      const onAbort = () => {
        try {
          req.destroy()
        } catch {
          // already torn down by finally
        }
      }
      let listening = false
      if (signal && typeof signal.addEventListener === 'function') {
        try {
          signal.addEventListener('abort', onAbort, { once: true })
          listening = true
        } catch {
          listening = false
        }
      }
      const headers = new Headers()
      let response
      const res = {
        statusCode: 200,
        setHeader(key, value) {
          headers.set(key, value)
        },
        end(body) {
          response = new Response(body, { status: this.statusCode, headers })
        }
      }
      try {
        await route.handler(req, res)
        if (!response) throw new Error('route handler did not finish its response')
        return response
      } finally {
        if (listening) {
          try {
            signal.removeEventListener('abort', onAbort)
          } catch {
            // a torn-down request may reject listener removal; nothing to do
          }
        }
        req.destroy()
      }
    }
  }
}
