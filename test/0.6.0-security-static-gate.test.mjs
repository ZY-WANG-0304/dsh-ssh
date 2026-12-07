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
//
// 0.6.0 Wave 4B F-08（门禁检测盲区）：审计用本文件自己的检测函数做探针，实测
// 三种写法会漏检，而它们都是路由里最常见的正确/错误形状：
//   - 多行失败体：`sendJson(res, 400, {` 后 `error:` 单独一行。旧规则只在
//     `sendJson(` 同一行找 `error:`，多行对象（路由里最常见）直接漏掉；
//   - 全大写别名：`const E = errorText(error)` 后 `error: E`。旧规则把「全大写
//     标识符」一律当静态常量放行，别名也混了过去（现支持传递别名与静态别名）；
//   - `error.message` 写日志：旧规则只认 `errorText(` 关键词，`${error.message}`
//     这种同样会带本机路径的写法不触发。
// 三类现在都有 planted 用例（必须红）与 clean 对照（必须绿），见「detector is
// not vacuous」用例；用旧检测器跑同样的 planted 用例全部漏检（报告有实测输出）。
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
/** Any of the masking wrappers, wherever it appears in the expression. */
const MASK_CALL = /\b(?:redactText|failureMessage|publicFailure|redactError)\s*\(/u
/** Module-level static copy constant, e.g. `NPM_REGISTRY_INVALID`. */
const STATIC_CONSTANT = /^(?:[A-Z][A-Z0-9_]{2,})(?:[,}\s]|$)/u
/** `input.error` / `body.error`: the request echoing its own field, not a producer. */
const ECHOED_INPUT = /^(?:input|body|payload|value)\??\.\w+/u
/** A value that still mentions the raw producer error (`error:` as an object key is copy). */
const PRODUCER = /\b(?:error|errorText)\b(?!\s*:)/u

/**
 * `const X = <value>` / `let` / `var` bindings of a module, first write wins.
 * Route modules use plain bindings for every alias, so this is enough to tell a
 * producer alias from static copy.
 */
function bindings(source) {
  const found = new Map()
  const matcher = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^\n;]+)/gu
  let match
  while ((match = matcher.exec(source)) !== null) {
    if (!found.has(match[1])) found.set(match[1], match[2].trim())
  }
  return found
}

/**
 * F-08 blind spot #2: an ALL-CAPS name is not automatically static copy.
 * `const E = errorText(error)` followed by `error: E` used to pass because
 * `STATIC_CONSTANT` exempted every uppercase identifier. Here every binding
 * whose value still mentions the producer error is unsafe — transitively, so a
 * two-step alias (`const A = errorText(error); const E = A`) cannot hide.
 * A value that goes through a mask wrapper stays safe.
 */
function unsafeAliases(source, found = bindings(source)) {
  const unsafe = new Set()
  let changed = true
  while (changed) {
    changed = false
    for (const [name, value] of found) {
      if (unsafe.has(name) || MASK_CALL.test(value)) continue
      const fromProducer = PRODUCER.test(value)
      const fromUnsafe = [...unsafe].some((other) => new RegExp(`\\b${other}\\b`, 'u').test(value))
      if (fromProducer || fromUnsafe) {
        unsafe.add(name)
        changed = true
      }
    }
  }
  return unsafe
}

/** `const alias = failureMessage(...)` / `= redactText(...)` makes `error: alias` safe. */
function safeAliases(source) {
  const aliases = new Set()
  const matcher = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:redactText|failureMessage|publicFailure|redactError)\(/gu
  let match
  while ((match = matcher.exec(source)) !== null) aliases.add(match[1])
  return aliases
}

/** A quoted literal (no interpolation) or `new Error('literal copy')`. */
function isStaticLiteral(value) {
  if (/^'[^']*'$/u.test(value) || /^"[^"]*"$/u.test(value)) return true
  if (/^`[^`]*`$/u.test(value)) return !/\$\{/u.test(value)
  return /^new Error\(\s*(?:'[^']*'|"[^"]*")/u.test(value)
}

/**
 * Names bound to plain copy (`const message = '远端文件已变化'`). Multi-line
 * `sendJson` bodies commonly forward a local copy constant; treating only the
 * wrapper results as safe would flag that correct shape.
 */
function staticAliases(source, found = bindings(source)) {
  const statics = new Set()
  let changed = true
  while (changed) {
    changed = false
    for (const [name, value] of found) {
      if (statics.has(name)) continue
      const literal = isStaticLiteral(value)
      const aliasOfStatic = [...statics].some((other) => value === other)
      if (literal || aliasOfStatic) {
        statics.add(name)
        changed = true
      }
    }
  }
  return statics
}

/** Everything the detector knows about a module's bound names. */
function nameContext(source) {
  const found = bindings(source)
  return {
    safe: safeAliases(source),
    unsafe: unsafeAliases(source, found),
    static: staticAliases(source, found)
  }
}

/**
 * Is the expression that feeds `error:`/`sendError(...)` already masked?
 * Deliberately conservative: anything that still mentions the producer error
 * (`error`, `errorText(error)`, a template interpolation of it) must be wrapped.
 */
function expressionSafe(tail, names) {
  const expr = String(tail || '').trim()
  if (!expr) return true
  const leading = expr.match(/^([A-Za-z_$][\w$]*)\s*(?:[,}]|$)/u)
  // F-08 blind spot #2: the unsafe-alias answer wins over every "looks static"
  // pattern below, ALL-CAPS included.
  if (leading && names.unsafe.has(leading[1])) return false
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
  // A bare identifier is only safe when the file proved it already masked or
  // that it is plain copy (a static local constant is not a producer).
  if (leading) {
    return names.safe.has(leading[1]) || names.static.has(leading[1])
      || STATIC_CONSTANT.test(leading[1]) || ECHOED_INPUT.test(leading[1])
  }
  // Anything else (call, optional chain, concatenation) is safe only if a mask
  // wrapper appears inside; `sendRedactedError` handles its own error object.
  return MASK_CALL.test(expr) || /sendRedactedError\s*\(/u.test(expr)
}

/** `(` minus `)` on one line, ignoring string/template quotes and `//` comments. */
function parenDelta(line) {
  let depth = 0
  let quote = ''
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = ''
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
      continue
    }
    if (char === '/' && line[index + 1] === '/') break
    if (char === '(') depth += 1
    else if (char === ')') depth -= 1
  }
  return depth
}

/**
 * F-08 blind spot #1: the `sendJson(...)` object literal is usually written
 * across several lines. Return the lines that belong to the call (the first
 * balanced `(...)` group) so the `error:` field can be found on its own line.
 */
function callRegion(lines, startIndex) {
  const region = []
  let depth = 0
  for (let index = startIndex; index < Math.min(lines.length, startIndex + 12); index += 1) {
    region.push(lines[index])
    depth += parenDelta(lines[index])
    if (depth <= 0) break
  }
  return region
}

/**
 * One finding = a user-visible failure/log sink whose `error` argument is the
 * raw producer value instead of the redacted one.
 */
function scanModule(relative, source) {
  const findings = []
  const names = nameContext(source)
  const lines = source.split('\n')
  const add = (index, line) => findings.push({ file: relative, line: index + 1, text: line.trim() })
  const lineOffset = (text, offset) => text.slice(0, offset).split('\n').length - 1

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^\s*(?:\/\/|\*)/u.test(line)) continue

    // A. sendJson(res, status, { ok: false, error: <expr> }): the user-visible
    // failure body. `sendPlainJson` is the code-free sibling (E.2) that skips
    // `enrichFailure`; its body must stay static copy, so it is scanned the same.
    // F-08 blind spot #1: the object literal usually spans several lines, so the
    // `error:` field is looked up in the whole `sendJson(...)` region, not just
    // this line (the old rule only checked the call line).
    if (/send(?:Plain)?Json\(/u.test(line)) {
      const text = callRegion(lines, index).join('\n')
      const at = text.indexOf('error:', text.search(/send(?:Plain)?Json\(/u))
      if (at >= 0) {
        const tail = text.slice(at + 'error:'.length, at + 240)
        if (!expressionSafe(tail, names)) {
          const offset = index + lineOffset(text, at)
          add(offset, lines[offset])
        }
      }
    }

    // B. sendError(res, status, <error>): support.js describes the raw error.
    if (/sendError\(/u.test(line)) {
      const call = line.slice(line.indexOf('sendError('))
      const firstArg = call.match(/^sendError\(\s*res\s*,\s*[^,]+,\s*([^,)]+)/u)
      if (firstArg) {
        const expr = firstArg[1].trim()
        const safe = expressionSafe(expr, names)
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

    // D. log('warn', `... ${errorText(error)}` / `${error.message}`) without the
    // mask (console channel, still "this machine's layout" on a screen a user
    // may screenshot). F-08 blind spot #3: `error.message` leaks the same text
    // as `errorText(error)`, but the old rule only looked for the latter.
    if (/\blog\b/u.test(line)
      && /(?:errorText\(|\berror(?:\?\.|\.)message\b)/u.test(line)
      && !/redactText\(/u.test(line)) {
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
 * Known raw sites outside this wave's write scope.
 *
 * Each entry pins ONE exact statement (whitespace-normalized, whole-line) and
 * the exact number of times that statement may appear in the file. The old
 * exemption matched `finding.text.includes(match)` with only a lower bound, so a
 * NEW unredacted sink that happened to contain an exempt substring stayed green
 * (w5a-testmut M179: a second `return sendError(res, 400, error)` in
 * `lib/routes/metrics.js` passed). Now the statement text and the occurrence
 * count are the identity: a new matching line makes the count wrong, and a
 * differently-worded wrapper is simply not exempt. Fixing a site without
 * deleting/updating its entry is still red (the ratchet must not rot).
 */
const EXEMPT = {
  'lib/routes/files-extra.js': [
    {
      text: "if (code === 'file-is-directory') return sendJson(res, 400, { ok: false, error: error.message || '该路径是目录，不能当作文件打开' })",
      count: 1,
      reason: 'file-is-directory 文案由 lib/editor.js 生成（本轮范围外）；该错误码不代表 fs 路径'
    },
    {
      text: 'return sendError(res, 400, error, { outcome: String(error?.outcome || \'\') })',
      count: 1,
      reason: 'sendError 的 describeError 透传；files-extra 不在本轮范围'
    },
    {
      text: 'if (error instanceof SyntaxError) return sendError(res, 400, error)',
      count: 1,
      reason: 'SyntaxError 分支；同上'
    }
  ],
  'lib/routes/metrics.js': [
    {
      text: 'return sendError(res, 400, error)',
      count: 1,
      reason: '采样失败透传；metrics 不在本轮范围'
    }
  ],
  'lib/routes/route-routes.js': [
    {
      text: 'throw codedError(\'config-write-failed\', `线路配置写入失败：${errorText(error)}`)',
      count: 1,
      reason: '线路配置写入失败会把 fs 报错（含 state 路径）带进文案；route-routes 不在本轮范围'
    },
    {
      text: 'return sendError(res, statusForError(error), error)',
      count: 1,
      reason: '线路操作失败透传；同上'
    }
  ],
  'lib/routes/known-hosts.js': [
    {
      text: 'log?.(\'warn\', `[ssh] known-hosts read failed: ${errorText(error)}`)',
      count: 1,
      reason: 'known-hosts 日志为控制台通道；不在本轮范围'
    },
    {
      text: 'return sendError(res, 400, error)',
      count: 6,
      reason: 'known-hosts 路由失败透传（六个 handler 各一处）；同上'
    },
    {
      text: 'log?.(\'warn\', `[ssh] known-hosts pending read failed: ${errorText(error)}`)',
      count: 1,
      reason: '同上'
    },
    {
      text: 'log?.(\'warn\', `[ssh] forget host key failed for ${displayHostKey(hostKey)}: ${errorText(error)}`)',
      count: 1,
      reason: '同上'
    },
    {
      text: 'log?.(\'warn\', `[ssh] closeHost failed after forgetting ${displayHostKey(hostKey)}: ${errorText(error)}`)',
      count: 1,
      reason: '同上'
    },
    {
      text: 'log?.(\'warn\', `[ssh] confirm host key failed for ${displayHostKey(hostKey)}: ${errorText(error)}`)',
      count: 1,
      reason: '同上'
    },
    {
      text: 'log?.(\'warn\', `[ssh] closeHost failed after confirming ${displayHostKey(hostKey)}: ${errorText(error)}`)',
      count: 1,
      reason: '同上'
    }
  ],
  'lib/routes/forwards.js': [
    {
      text: 'log(\'warn\', `[forward] 列出转发规则失败: ${errorText(error)}`)',
      count: 1,
      reason: 'forwards 日志为控制台通道；不在本轮范围'
    },
    {
      text: 'return sendError(res, 400, error)',
      count: 1,
      reason: '转发规则失败透传；同上'
    },
    {
      text: 'result = { remote: [], local: [], scannedAt: nowIso(), error: errorText(error) }',
      count: 1,
      reason: '转发端口扫描的降级行；同上'
    },
    {
      text: 'return sendError(res, 400, error, {',
      count: 2,
      reason: '转发操作失败透传（两个 handler）；同上'
    },
    {
      text: 'log(\'warn\', `[forward] 重新确认 ${host?.name || host?.id || \'设备\'} 的转发失败: ${errorText(error)}`)',
      count: 1,
      reason: 'forwards 重新确认日志；同上'
    }
  ],
  'lib/routes/terminal.js': [
    {
      text: 'return sendError(res, statusForError(name, error), error)',
      count: 1,
      reason: '终端失败透传；terminal 不在本轮范围'
    }
  ]
}

/**
 * The reviewed exemption budget (audit w5b / w5a-testmut M179): the number of raw
 * sink sites the table above accounts for, and the number of those that are the
 * bare `return sendError(res, 400, error)` shape. Both are upper bounds as well
 * as lower bounds: a new leak that matches an exempt statement trips the exact
 * per-entry `count`, and a new bare outlet trips this count even if somebody
 * widened the table to match it. Raising either is a reviewed security decision,
 * never a make-it-green edit.
 */
const PINNED_EXEMPTED_SITES = 25
const PINNED_BARE_SEND_ERROR_EXITS = 8
/** The most dangerous shape: a 400 failure that serializes the raw producer error. */
const BARE_SEND_ERROR_EXIT = /^return sendError\(res, 400, error\)$/u

/** Collapse runs of whitespace so an indentation/line-wrap edit is not an identity change. */
function normalizeStatement(text) {
  return String(text ?? '').replace(/\s+/gu, ' ').trim()
}

/**
 * Applies the exemption table to scanned findings by exact statement identity.
 * Returns the matched/unmatched findings plus every count that drifted from its
 * pinned value (both a stale entry with 0 hits and a new duplicate sink).
 */
function auditFindings(findings, exempt = EXEMPT) {
  const matched = new Map()
  for (const [file, entries] of Object.entries(exempt)) matched.set(file, entries.map(() => 0))
  const exempted = []
  const unexempted = []
  for (const finding of findings) {
    const allow = exempt[finding.file]
    const index = allow
      ? allow.findIndex((entry) => normalizeStatement(finding.text) === normalizeStatement(entry.text))
      : -1
    if (index < 0) {
      unexempted.push(finding)
      continue
    }
    matched.get(finding.file)[index] += 1
    exempted.push(finding)
  }
  const countProblems = []
  for (const [file, entries] of Object.entries(exempt)) {
    entries.forEach((entry, index) => {
      const hits = matched.get(file)[index]
      if (hits !== entry.count) {
        countProblems.push(
          `${file}: exemption pins exactly ${entry.count} matching line(s), found ${hits} — ${normalizeStatement(entry.text)}`
        )
      }
    })
  }
  return { exempted, unexempted, countProblems }
}

/** Every finding the scanner reports for the route modules the registry imports. */
function allRouteFindings() {
  const { imports } = routeRegistry()
  const findings = []
  for (const entry of imports) {
    const relative = entry.module.replace(/^\.\//u, 'lib/')
    findings.push(...scanModule(relative, read(relative)))
  }
  return findings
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
  const findings = allRouteFindings()
  const { exempted, unexempted, countProblems } = auditFindings(findings)

  assert.deepEqual(
    unexempted.map((finding) => `${finding.file}:${finding.line} ${finding.text}`),
    [],
    `unredacted failure sink(s) found — wrap the error in redactText/failureMessage or ask root for an exemption:\n${unexempted.map((finding) => `${finding.file}:${finding.line} ${finding.text}`).join('\n')}`
  )

  // Ratchet + upper bound: an exemption whose code is gone must be removed with
  // it, and an exemption with more matches than pinned is a new raw sink that
  // happened to copy the exempt statement (w5a-testmut M179).
  assert.deepEqual(countProblems, [], `exemption table drifted from the pinned sites:\n${countProblems.join('\n')}`)

  // The reviewed security budget: exactly this many raw sites are exempt, and
  // exactly this many of them are the bare `return sendError(res, 400, error)`
  // shape (a new bare outlet is red even if the table were widened to match it).
  assert.equal(exempted.length, PINNED_EXEMPTED_SITES, 'the number of raw sink sites drifted from the pinned exemption budget')
  const bare = exempted.filter((finding) => BARE_SEND_ERROR_EXIT.test(normalizeStatement(finding.text)))
  assert.equal(
    bare.length,
    PINNED_BARE_SEND_ERROR_EXITS,
    'the number of bare `return sendError(res, 400, error)` outlets drifted from the pinned budget'
  )
})

test('SEC-09 static gate: the exemption ratchet cannot be widened by a new sink or a looser entry', () => {
  const findings = allRouteFindings()
  const baseline = auditFindings(findings)
  assert.deepEqual(baseline.unexempted, [])
  assert.deepEqual(baseline.countProblems, [])

  // Exactly the M179 mutation shape: the same exempt statement appears twice in
  // metrics.js. The exact per-entry count must catch it.
  const metricsLine = findings.find(
    (finding) => finding.file === 'lib/routes/metrics.js' && normalizeStatement(finding.text) === 'return sendError(res, 400, error)'
  )
  assert.ok(metricsLine, 'the exempt metrics site must still be present')
  const duplicated = [...findings, { ...metricsLine, line: 999 }]
  const duplicateAudit = auditFindings(duplicated)
  assert.equal(duplicateAudit.unexempted.length, 0, 'a copied exempt line is matched by the table…')
  assert.equal(duplicateAudit.countProblems.length, 1, '…but its occurrence count must exceed the pin')
  assert.match(duplicateAudit.countProblems[0], /pins exactly 1 matching line\(s\), found 2/u)

  // The substring escape hatch is gone: wrapping the exempt statement inside a
  // new function (the exact M179 mutation) is a different statement, so it is
  // simply not exempt.
  const wrapped = [
    ...findings,
    {
      file: 'lib/routes/metrics.js',
      line: 998,
      text: 'function __probeUnredactedSink(res, error) { return sendError(res, 400, error) }'
    }
  ]
  const wrappedAudit = auditFindings(wrapped)
  assert.equal(wrappedAudit.unexempted.length, 1)
  assert.match(wrappedAudit.unexempted[0].text, /__probeUnredactedSink/u)
  assert.deepEqual(wrappedAudit.countProblems, [], 'the new sink is unexempted rather than being counted as the old one')

  // Widening the table to match the duplicate still trips the bare-outlet budget.
  const widened = {
    ...EXEMPT,
    'lib/routes/metrics.js': EXEMPT['lib/routes/metrics.js'].map((entry) => (
      normalizeStatement(entry.text) === 'return sendError(res, 400, error)' ? { ...entry, count: 2 } : entry
    ))
  }
  const widenedAudit = auditFindings(duplicated, widened)
  assert.deepEqual(widenedAudit.countProblems, [], 'fixture: a widened entry accounts for both sites')
  const widenedBare = widenedAudit.exempted.filter((finding) => BARE_SEND_ERROR_EXIT.test(normalizeStatement(finding.text)))
  assert.equal(widenedBare.length, PINNED_BARE_SEND_ERROR_EXITS + 1, 'the bare-outlet cap must make the widened table fail')
})

test('SEC-09 static gate: the detector is not vacuous (plants are caught)', () => {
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

  // F-08: the three shapes the old detector provably missed. Each one is a
  // complete snippet (multi-line plants are scanned as the file they are).
  const blindSpots = [
    {
      label: 'multi-line sendJson failure body',
      source: 'return sendJson(res, 400, {\n  ok: false,\n  error: errorText(error)\n})'
    },
    {
      label: 'multi-line sendPlainJson failure body',
      source: 'return sendPlainJson(res, 404, {\n  ok: false,\n  error: errorText(error)\n})'
    },
    {
      label: 'ALL-CAPS alias of the raw producer',
      source: "const ERR_TEXT = errorText(error)\nreturn sendJson(res, 400, { ok: false, error: ERR_TEXT })"
    },
    {
      label: 'transitive ALL-CAPS alias of the raw producer',
      source: 'const RAW_TEXT = errorText(error)\nconst ERR_TEXT = RAW_TEXT\nreturn sendJson(res, 400, { ok: false, error: ERR_TEXT })'
    },
    {
      label: 'log line interpolating error.message',
      source: "log('warn', `read failed: ${error.message}`)"
    },
    {
      label: 'log line interpolating error?.message',
      source: "log('warn', `read failed: ${error?.message}`)"
    }
  ]
  for (const { label, source } of blindSpots) {
    assert.equal(
      scanModule('lib/routes/planted.js', source).length >= 1,
      true,
      `F-08 blind spot must be flagged: ${label}`
    )
  }

  // The safe-alias path is itself proven, not just implied by STATIC_CONSTANT.
  assert.equal(
    expressionSafe('masked', nameContext('const masked = redactText(errorText(error), store)')),
    true
  )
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

  // The multi-line / alias rules must not over-flag the correct equivalents.
  const cleanBlocks = [
    {
      label: 'multi-line sendJson with a masked error',
      source: 'return sendJson(res, 400, {\n  ok: false,\n  error: redactText(errorText(error), store)\n})'
    },
    {
      label: 'multi-line sendJson forwarding a static copy constant',
      source: "const message = '远端文件已变化，未覆盖'\nreturn sendJson(res, 409, {\n  ok: false,\n  error: message\n})"
    },
    {
      label: 'lowercase alias of a mask wrapper',
      source: 'const masked = redactText(errorText(error), store)\nreturn sendJson(res, 400, { ok: false, error: masked })'
    },
    {
      label: 'object built first with a masked error, then sent',
      source: 'const failure = {\n  ok: false,\n  error: redactText(errorText(error), store)\n}\nreturn sendJson(res, 400, failure)'
    },
    {
      label: 'log line interpolating error.message through redactText',
      source: "log('warn', redactText(`read failed: ${error.message}`, store))"
    }
  ]
  for (const { label, source } of cleanBlocks) {
    assert.deepEqual(scanModule('lib/routes/clean.js', source), [], `clean block must pass: ${label}`)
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
