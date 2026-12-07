// 0.6.0 Wave 3 SEC-09：脱敏门禁从「手挑 10 条路由」改成「按 lib/routes.js
// 的注册清单自动覆盖全部路由模块」。
//
// 之前的 S.8 动态门禁只实例化并扫描 10 来条路由的输出；新路由（或既有模块里
// 新增的失败分支）在测试里根本不存在，于是「失败体/日志透传本机路径」这类问题
// 只能靠人肉复审。这里补一条**静态但自动**的门禁：
//
//   1. 从 `lib/routes.js` 解析 import 进来的每一个 `register*Routes` 模块，
//      并核对它确实被 `register...(register)` 调用（加了模块却忘了注册也会红）；
//   2. 逐行扫每个模块里所有用户可见的失败/日志出口——`sendJson` 的
//      `{ ok:false, error: <expr> }`、`sendError(res, ..., error)`、裸
//      `codedError(..., ${errorText(error)})`、`log(..., ${errorText(error)})`、
//      `error: errorText(error)` 这类赋值——要求 `error` 经过 `redactText` /
//      `failureMessage` / `sendRedactedError` 处理，或本身是静态字面量/请求回显；
//   3. 本轮写作用域之外的模块（metrics / route-routes / known-hosts / forwards /
//      terminal / files-extra）里已知的原始透传点进 `EXEMPT`：每条豁免都写明
//      原因和能匹配到的代码片段，**而且是双向 ratchet**——修掉一处泄漏却没删对应
//      豁免条目同样会红，避免豁免表越积越松。
//
// 于是「新增路由默认被测」：新模块会被自动拉进扫描（不在豁免表里就必须干净），
// 既有模块新增的失败分支也自动纳入；只有明确登记过的旧残留可以存在。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')

function read(relative) {
  return readFileSync(join(repo, relative), 'utf8')
}

/** `import { registerXxxRoutes } from './routes/xxx.js'` lines of the registry. */
function routeRegistry() {
  const source = read('lib/routes.js')
  const imports = []
  const matcher = /^import \{ (register\w+Routes) \} from '(\.\/routes\/[\w-]+\.js)'$/gmu
  let match
  while ((match = matcher.exec(source)) !== null) {
    imports.push({ symbol: match[1], module: match[2] })
  }
  return { source, imports }
}

const WRAPPER = /^(?:redactText|failureMessage|publicFailure|redactError|sendRedactedError)\(/u
/** Module-level static copy constant, e.g. `NPM_REGISTRY_INVALID`. */
const STATIC_CONSTANT = /^(?:[A-Z][A-Z0-9_]{2,})(?:[,}\s]|$)/u
/** `input.error` / `body.error`: the request echoing its own field, not a producer. */
const ECHOED_INPUT = /^(?:input|body|payload|value)\??\.\w+/u

/** `const alias = failureMessage(...)` / `= redactText(...)` makes `error: alias` safe. */
function safeAliases(source) {
  const aliases = new Set()
  const matcher = /const (\w+) = (?:failureMessage|redactText)\(/gu
  let match
  while ((match = matcher.exec(source)) !== null) aliases.add(match[1])
  return aliases
}

/**
 * Is the expression that feeds `error:`/`sendError(...)` already masked?
 * Deliberately conservative: anything that still mentions the producer error
 * (`error`, `errorText(error)`, a template interpolation of it) must be wrapped.
 */
function expressionSafe(tail, aliases) {
  const expr = String(tail || '').trim()
  if (!expr) return true
  if (WRAPPER.test(expr)) return true
  if (STATIC_CONSTANT.test(expr)) return true
  if (ECHOED_INPUT.test(expr)) return true
  // `new Error('literal copy')` is static copy, not a producer message.
  if (/^new Error\(\s*(?:'[^']*'|"[^"]*")/u.test(expr)) return true
  const first = expr[0]
  if (first === "'" || first === '"') {
    // A quoted literal: safe unless something concatenates the producer into it.
    return !/\+\s*(?:error|errorText\()/u.test(expr)
  }
  if (first === '`') {
    // A template literal is safe only when it interpolates no producer error.
    const interpolations = [...expr.matchAll(/\$\{([^}]*)\}/gu)].map((match) => match[1])
    return interpolations.every((inner) => !/\b(?:error|errorText)\b/u.test(inner))
  }
  // A bare identifier is only safe when the file proved it already masked.
  const identifier = expr.match(/^([A-Za-z_$][\w$]*)\s*(?:[,}]|$)/u)
  if (identifier) {
    return aliases.has(identifier[1]) || STATIC_CONSTANT.test(identifier[1]) || ECHOED_INPUT.test(identifier[1])
  }
  // Anything else (call, optional chain, concatenation) is safe only if a mask
  // wrapper appears inside; `sendRedactedError` handles its own error object.
  return /(?:redactText|failureMessage|sendRedactedError)\(/u.test(expr)
}

/**
 * One finding = a user-visible failure/log sink whose `error` argument is the
 * raw producer value instead of the redacted one.
 */
function scanModule(relative, source) {
  const findings = []
  const aliases = safeAliases(source)
  const lines = source.split('\n')
  const add = (index, line) => findings.push({ file: relative, line: index + 1, text: line.trim() })

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^\s*(?:\/\/|\*)/u.test(line)) continue

    // A. sendJson(res, status, { ok: false, error: <expr> }): the user-visible
    // failure body. `sendPlainJson` is the code-free sibling (E.2) that skips
    // `enrichFailure`; its body must stay static copy, so it is scanned the same.
    if (/send(?:Plain)?Json\(/u.test(line)) {
      const at = line.indexOf('error:')
      if (at >= 0 && !expressionSafe(line.slice(at + 'error:'.length), aliases)) add(index, line)
    }

    // B. sendError(res, status, <error>): support.js describes the raw error.
    if (/sendError\(/u.test(line)) {
      const call = line.slice(line.indexOf('sendError('))
      const firstArg = call.match(/^sendError\(\s*res\s*,\s*[^,]+,\s*([^,)]+)/u)
      if (firstArg) {
        const expr = firstArg[1].trim()
        const safe = expressionSafe(expr, aliases)
          || /^(?:codedError|missingError|notFoundError|missingFileError|editorMissingError)\b/u.test(expr)
        if (!safe) {
          // `sendError(res, status, {` continues on the next lines: the object
          // literal itself must mask the message.
          if (expr.startsWith('{')) {
            const ahead = lines.slice(index, index + 8).join('\n')
            if (!/redactText\(/u.test(ahead)) add(index, line)
          } else {
            add(index, line)
          }
        }
      } else if (!/redactText\(|codedError\(|sendRedactedError\(/u.test(call)) {
        // A multi-line call: the object literal below must mask on its own.
        const ahead = lines.slice(index, index + 8).join('\n')
        if (!/redactText\(/u.test(ahead)) add(index, line)
      }
    }

    // C. codedError(... ${errorText(error)}) carries the producer text into copy.
    if (/codedError\(/u.test(line) && /errorText\(/u.test(line) && !/redactText\(/u.test(line)) {
      add(index, line)
    }

    // D. log('warn', `... ${errorText(error)}`) without the mask (console channel,
    // still "this machine's layout" on a screen a user may screenshot).
    if (/\blog\b/u.test(line) && /errorText\(/u.test(line) && !/redactText\(/u.test(line)) {
      add(index, line)
    }

    // E. `error: errorText(error)` outside sendJson (result rows, append lines).
    if (/(?:^|[{,]\s*)error:\s*errorText\(error\)/u.test(line) && !/redactText\(/u.test(line)) {
      add(index, line)
    }
  }
  return findings
}

/**
 * Known raw sites outside this wave's write scope. Each entry is a code snippet
 * that must still match at least one finding: fixing the site without deleting
 * the exemption is a failure too (the ratchet must not rot).
 */
const EXEMPT = {
  'lib/routes/files-extra.js': [
    { match: "error: error.message || '该路径是目录", reason: 'file-is-directory 文案由 lib/editor.js 生成（本轮范围外）；该错误码不代表 fs 路径' },
    { match: 'return sendError(res, 400, error, { outcome:', reason: 'sendError 的 describeError 透传；files-extra 不在本轮范围' },
    { match: 'sendError(res, 400, error)', reason: 'SyntaxError 分支；同上' }
  ],
  'lib/routes/metrics.js': [
    { match: 'return sendError(res, 400, error)', reason: '采样失败透传；metrics 不在本轮范围' }
  ],
  'lib/routes/route-routes.js': [
    { match: '线路配置写入失败：${errorText(error)}', reason: '线路配置写入失败会把 fs 报错（含 state 路径）带进文案；route-routes 不在本轮范围' },
    { match: 'return sendError(res, statusForError(error), error)', reason: '线路操作失败透传；同上' }
  ],
  'lib/routes/known-hosts.js': [
    { match: 'known-hosts read failed', reason: 'known-hosts 日志为控制台通道；不在本轮范围' },
    { match: 'known-hosts pending read failed', reason: '同上' },
    { match: 'forget host key failed', reason: '同上' },
    { match: 'closeHost failed after forgetting', reason: '同上' },
    { match: 'confirm host key failed', reason: '同上' },
    { match: 'closeHost failed after confirming', reason: '同上' },
    { match: 'return sendError(res, 400, error)', reason: 'known-hosts 路由失败透传；同上' }
  ],
  'lib/routes/forwards.js': [
    { match: '列出转发规则失败', reason: 'forwards 日志为控制台通道；不在本轮范围' },
    { match: '的转发失败', reason: 'forwards 重新确认日志；同上' },
    { match: 'return sendError(res, 400, error)', reason: '转发规则失败透传；同上' },
    { match: 'error: errorText(error)', reason: '转发端口扫描的降级行；同上' },
    { match: 'return sendError(res, 400, error, {', reason: '转发操作失败透传；同上' }
  ],
  'lib/routes/terminal.js': [
    { match: 'sendError(res, statusForError(name, error), error)', reason: '终端失败透传；terminal 不在本轮范围' }
  ]
}

test('SEC-09 registry: every register*Routes import of lib/routes.js is scanned and registered', () => {
  const { source, imports } = routeRegistry()
  assert.equal(imports.length, 14, `expected the full route registry, found ${imports.length}`)
  for (const entry of imports) {
    const relative = entry.module.replace(/^\.\//u, 'lib/')
    assert.equal(existsSync(join(repo, relative)), true, `${relative} must exist`)
    const registered = new RegExp(`^\\s*${entry.symbol}\\(register\\)$`, 'mu').test(source)
    assert.equal(registered, true, `${entry.symbol} is imported but never called with (register)`)
  }
  // The registry is the source of truth: dropping a module silently stops
  // covering it, so the module list is pinned and must be updated on purpose.
  assert.deepEqual(
    imports.map((entry) => entry.module).sort(),
    [
      './routes/files-extra.js',
      './routes/files.js',
      './routes/forwards.js',
      './routes/hosts-extra.js',
      './routes/hosts.js',
      './routes/known-hosts.js',
      './routes/metrics.js',
      './routes/misc.js',
      './routes/plugins.js',
      './routes/route-routes.js',
      './routes/ssh-config-routes.js',
      './routes/terminal.js',
      './routes/transfer.js',
      './routes/workspaces.js'
    ],
    'a route module was added/removed: extend or trim the SEC-09 coverage accordingly'
  )
})

test('SEC-09 static gate: every user-visible failure sink is redacted or explicitly exempted', () => {
  const { imports } = routeRegistry()
  const findings = []
  const exempt = new Map()
  for (const [file, entries] of Object.entries(EXEMPT)) {
    exempt.set(file, entries.map((entry) => ({ ...entry, matched: 0 })))
  }

  for (const entry of imports) {
    const relative = entry.module.replace(/^\.\//u, 'lib/')
    const source = read(relative)
    const found = scanModule(relative, source)
    const allow = exempt.get(relative)
    if (!allow) {
      findings.push(...found)
      continue
    }
    for (const finding of found) {
      const hit = allow.find((candidate) => finding.text.includes(candidate.match))
      if (!hit) {
        findings.push(finding)
        continue
      }
      hit.matched += 1
    }
  }

  assert.deepEqual(
    findings.map((finding) => `${finding.file}:${finding.line} ${finding.text}`),
    [],
    `unredacted failure sink(s) found — wrap the error in redactText/failureMessage or ask root for an exemption:\n${findings.map((finding) => `${finding.file}:${finding.line} ${finding.text}`).join('\n')}`
  )

  // Ratchet: an exemption whose code is gone must be removed with it.
  const rot = []
  for (const [file, entries] of Object.entries(EXEMPT)) {
    const live = exempt.get(file)
    entries.forEach((entry, index) => {
      if (live[index].matched === 0) rot.push(`${file}: exemption no longer matches any code line — ${entry.match}`)
    })
  }
  assert.deepEqual(rot, [], `stale exemption(s):\n${rot.join('\n')}`)
})

test('SEC-09 static gate: the detector is not vacuous (plants are caught)', () => {
  const aliases = new Set(['masked'])
  const planted = [
    "return sendJson(res, 400, { ok: false, error: errorText(error) })",
    "return sendPlainJson(res, 404, { ok: false, error: errorText(error) })",
    'return sendError(res, 400, error)',
    "const failure = codedError('config-write-failed', `写失败：${errorText(error)}`)",
    "log('warn', `read failed: ${errorText(error)}`)",
    'rows.push({ id, error: errorText(error) })',
    'return sendJson(res, 400, { ok: false, error: `bad ${error?.message}` })'
  ]
  for (const line of planted) {
    assert.equal(scanModule('lib/routes/planted.js', line).length >= 1, true, `plant must be flagged: ${line}`)
  }
  assert.equal(expressionSafe(aliases.size ? 'masked' : 'masked', aliases), true)
  // And the wrapped forms are not flagged.
  const clean = [
    'return sendJson(res, 400, { ok: false, error: redactText(errorText(error), store) })',
    'return sendJson(res, 400, { ok: false, error: failureMessage(store, error) })',
    "return sendJson(res, 405, { ok: false, error: 'method not allowed' })",
    "log('warn', redactText(`read failed: ${errorText(error)}`, store))",
    'return sendRedactedError(res, 400, error, store)',
    "return sendPlainJson(res, 404, { ok: false, error: '文件不存在或不可读' })",
    'const failure = { ok: false, error: `no workspace ${workspaceId}` }'
  ]
  for (const line of clean) {
    assert.deepEqual(scanModule('lib/routes/clean.js', line), [], `clean line must pass: ${line}`)
  }
})

test('SEC-09 static gate: the modules this wave edited are fully clean', () => {
  const { imports } = routeRegistry()
  const edited = new Set(['./routes/files.js', './routes/hosts.js', './routes/workspaces.js'])
  for (const entry of imports) {
    if (!edited.has(entry.module)) continue
    const relative = entry.module.replace(/^\.\//u, 'lib/')
    assert.deepEqual(
      scanModule(relative, read(relative)).map((finding) => `${finding.line} ${finding.text}`),
      [],
      `${relative} must not leak an unredacted producer error`
    )
  }
})
