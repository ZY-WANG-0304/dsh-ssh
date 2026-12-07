// AUTO-GENERATED from lib/http-routes.js by scripts/vendor-packages.mjs - do not edit by hand.
// Neutral HTTP request/response helpers for route handlers.
//
// This module is deliberately thin: it may only depend on `./http-constants.js`
// and `./errors.js`, so a split feature route can answer requests without
// pulling in native/local/targets/SSH/route concerns. Legacy
// `lib/routes/support.js` re-exports these same bindings for compatibility.

import { MAX_BODY_BYTES } from './http-constants.js'
import { describeError, enrichFailure } from './errors.js'

export { MAX_BODY_BYTES }

export async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {}
  return JSON.parse(text)
}

export function sendJson(res, status, value) {
  const body = JSON.stringify(enrichFailure(value))
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

/**
 * Answer a failure with the actionable half attached: `code` for the client's
 * own translation, `hint` for the one-line next step, and — when the code
 * carries that evidence (spec T) — `stage` and `action`. The core body is
 * unchanged, so older clients keep reading `error`/`code`/`hint`/`retryable`.
 */
export function sendError(res, status, error, extra = {}) {
  const failure = describeError(error)
  const body = {
    ok: false,
    error: failure.message,
    code: failure.code,
    hint: failure.hint,
    hintEn: failure.hintEn,
    retryable: failure.retryable
  }
  // Optional by contract: a failure without stage evidence sends no field at
  // all, so its body stays byte-identical to 0.4.1.
  if (failure.stage) body.stage = failure.stage
  if (failure.action) body.action = failure.action
  return sendJson(res, status, { ...body, ...extra })
}
