// `connectionRoute()` is shared by the Web carrier and Desktop connection API.
// It depends only on node:stream and the neutral `http-constants.js` module;
// the body cap is re-exported from legacy `routes/support.js` for compatibility.
// These tests drive the adapter with real Request objects, so a dangling
// identifier fails here with its own error instead of a blank 400 in the app.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { connectionRoute } from '../lib/connection-route.js'
import { connectionRoute as legacyConnectionRoute } from '../lib/routes.js'
import { MAX_BODY_BYTES } from '../lib/http-constants.js'
import { MAX_BODY_BYTES as legacyMaxBodyBytes } from '../lib/routes/support.js'

test('legacy exports retain the same adapter and body-cap bindings', () => {
  assert.equal(legacyConnectionRoute, connectionRoute)
  assert.equal(legacyMaxBodyBytes, MAX_BODY_BYTES)
})

const PATH = '/ssh-remote/x'

// connectionRoute() only reads `path` and `handler`; the real carrier object
// carries the rest (methods, requestBody), so a bare route is enough here.
function adapter(handler) {
  return connectionRoute({ path: PATH, handler })
}

async function drain(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

// A route that hangs would otherwise stall the whole run without naming the
// test that hung, so every fetch is raced against a deadline.
function within(promise, ms = 2000) {
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`route did not settle within ${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function get() {
  return new Request(`http://host${PATH}?q=1`, { method: 'GET' })
}

test('the handler sees req.method and the path+query, not the full url', async () => {
  let seen
  const route = adapter(async (req, res) => {
    seen = { method: req.method, url: req.url }
    res.end('ok')
  })
  const response = await within(route.fetch(get()))
  assert.equal(seen.method, 'GET')
  assert.equal(seen.url, '/ssh-remote/x?q=1')
  assert.equal(await response.text(), 'ok')
})

test('a POST body is readable from req and arrives byte-identical', async () => {
  const payload = Buffer.from(JSON.stringify({ a: 1 }), 'utf8')
  let received
  const route = adapter(async (req, res) => {
    received = await drain(req)
    res.end('{}')
  })
  await within(route.fetch(new Request(`http://host${PATH}`, { method: 'POST', body: payload })))
  assert.ok(received.equals(payload), 'the adapter must not re-encode the body')
  assert.deepEqual(JSON.parse(received.toString('utf8')), { a: 1 })
})

test('a GET with no body leaves req empty and the route settles', async () => {
  let length = -1
  const route = adapter(async (req, res) => {
    length = (await drain(req)).length
    res.end('empty')
  })
  const response = await within(route.fetch(new Request(`http://host${PATH}`, { method: 'GET' })))
  assert.equal(length, 0, 'a bodyless request must still end its stream')
  assert.equal(await response.text(), 'empty')
})

test('statusCode, setHeader and end() become the returned Response', async () => {
  const route = adapter(async (req, res) => {
    res.statusCode = 201
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('x-trace', 'carrier')
    res.end(JSON.stringify({ ok: true }))
  })
  const response = await within(route.fetch(get()))
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('x-trace'), 'carrier')
  assert.deepEqual(await response.json(), { ok: true })
})

test('a handler that throws rejects fetch() with its own error', async () => {
  const route = adapter(async () => {
    throw new Error('handler exploded')
  })
  await assert.rejects(within(route.fetch(get())), /handler exploded/u)
})

test('a handler that never calls end() rejects as an unfinished response', async () => {
  const route = adapter(async () => {})
  await assert.rejects(within(route.fetch(get())), /route handler did not finish its response/u)
})

test('a body over MAX_BODY_BYTES answers 413 and never reaches the handler', async () => {
  let called = false
  const route = adapter(async (req, res) => {
    called = true
    res.end('{}')
  })
  const body = new Uint8Array(MAX_BODY_BYTES + 1)
  const response = await within(route.fetch(new Request(`http://host${PATH}`, { method: 'POST', body })))
  assert.equal(response.status, 413)
  assert.deepEqual(await response.json(), { ok: false, error: 'request body too large' })
  assert.equal(called, false)
})

test('the desktop route keeps the /api prefix and the verbs the route declares', () => {
  // Both carriers serve the same route table: the app mounts it under /api and
  // the web server mounts it at the root. If the adapter kept its own verb list,
  // a route the browser serves would silently 404 in the app.
  const route = connectionRoute({ path: PATH, methods: ['DELETE'], handler: async (req, res) => res.end('') })
  assert.equal(route.path, '/api/ssh-remote/x')
  assert.deepEqual(route.methods, ['DELETE'])
  assert.equal(route.requestBody, 'buffered')
  assert.deepEqual(adapter(async (req, res) => res.end('')).methods, ['GET', 'POST'], 'no declared verbs falls back to the two the plugin uses')
})

// Split feature routes must be able to answer HTTP requests without dragging in
// native/local/targets/SSH/route concerns, so the neutral helpers live in their
// own module. The dependency set is the whole point of the extraction, so it is
// pinned here rather than left to review.
const NEUTRAL_HELPERS = 'lib/http-routes.js'
const ALLOWED_NEUTRAL_DEPS = ['./http-constants.js', './errors.js']

function sourceOf(relative) {
  return readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8')
}

function staticSpecifiers(source) {
  const specifiers = []
  for (const match of source.matchAll(/\bfrom\s*'([^']+)'/gu)) specifiers.push(match[1])
  for (const match of source.matchAll(/^\s*import\s*'([^']+)'/gmu)) specifiers.push(match[1])
  return specifiers
}

test('lib/http-routes.js depends only on the neutral constants and errors modules', () => {
  const source = sourceOf(NEUTRAL_HELPERS)
  assert.deepEqual(
    [...new Set(staticSpecifiers(source))].sort(),
    [...ALLOWED_NEUTRAL_DEPS].sort(),
    'the neutral helper module may only import http-constants.js and errors.js'
  )
  assert.doesNotMatch(source, /\bimport\s*\(/u, 'no dynamic import: it would hide a heavy dependency')
  assert.doesNotMatch(source, /\brequire\s*\(/u, 'this is an ESM module')
})

test('lib/routes/support.js re-exports the neutral helpers instead of redefining them', () => {
  const source = sourceOf('lib/routes/support.js')
  const reExport = source.match(/export\s*\{([^}]*)\}\s*from\s*'\.\.\/http-routes\.js'/u)
  assert.ok(reExport, 'support.js must re-export the helpers from ../http-routes.js')
  const names = reExport[1].split(',').map((name) => name.trim()).filter(Boolean)
  assert.deepEqual(names.sort(), ['MAX_BODY_BYTES', 'readBody', 'sendError', 'sendJson'])
  assert.doesNotMatch(
    source,
    /\b(?:export\s+)?(?:async\s+)?function\s+(?:readBody|sendJson|sendError)\b/u,
    'the helper bodies moved to http-routes.js; a local copy would silently diverge'
  )
})

test('the legacy support.js exports are the same bindings as the neutral module', () => {
  // Identity, not just equal behaviour: route modules import through support.js,
  // so both paths must resolve to one implementation.
  return import('../lib/http-routes.js').then((neutral) => import('../lib/routes/support.js').then((support) => {
    assert.equal(support.MAX_BODY_BYTES, neutral.MAX_BODY_BYTES)
    assert.equal(support.readBody, neutral.readBody)
    assert.equal(support.sendJson, neutral.sendJson)
    assert.equal(support.sendError, neutral.sendError)
  }))
})
