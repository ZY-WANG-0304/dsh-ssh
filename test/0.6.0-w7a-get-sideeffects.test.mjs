// 0.6.0 Wave 7B（W7A Host 审计 §2 缺口 6）：有副作用的 GET 目前没有自动门禁。
//
// 背景（人话版）：插件的本地 JSON 接口挂在 DSH 的 webServer 上。写方法
// （POST/PUT/PATCH/DELETE）会被 SEC-10 的 Origin / Sec-Fetch-Site 守卫拦住；
// 但 0.5.0 契约里还有一批「用 GET 却会改状态」的路由（探测设备身份、重新采样
// 远端、扫描端口……）。这类路由必须登记进 `lib/routes.js` 的 SIDE_EFFECT_GETS
// 集合，守卫才会把它们当作写请求来挡；漏登记的 GET 就是一条跨站可触发的写口。
//
// 现状的门禁只保证「SIDE_EFFECT_GETS 集合本身没有漂移」：`test/0.6.0-security-csrf.test.mjs`
// 把集合的 10 条与字面量 pin 双向比对，也有「每条都是真实路由、载体层真的 403」
// 的行为测试。它**不知道**路由模块里是否新出现了一条有副作用的 GET —— 新路由
// 忘了登记，集合没有变化，门禁全绿。W7A 审计把这条列为缺口 6（A 面）。
//
// 本文件补的就是这一步，静态扫 `lib/routes.js` 注册的 14 个路由模块：
//
//   1. 从每个模块源码里解析出每条注册路由（path / methods / 处理器文本）；
//   2. 只保留「GET 真的能进入」的处理器：显式 methods 含 GET，或（历史写法）
//      未声明 methods 时按处理器里的 `req.method` 守卫推导。`if (req.method !==
//      'POST') return 405` 这类守卫意味着 GET 到不了后面；`!== 'GET'` 守卫后面
//      的代码、`=== 'GET'` 分支、以及无守卫处理器全部算 GET 代码；
//   3. 在 GET 代码里找写动词（store.save / saveSoon / patchHost /
//      patchWorkspace / upsertHost / removeHost / persist( / .start( / .stop(
//      等）；处理器委托给同模块里 `handleXxx` 之类的函数时，把被调函数的函数体
//      一并纳入（只纳入 GET 可达的部分，`!== 'POST'` 的委托函数会被剪掉）；
//   4. 有写动词却不在 `test/0.6.0-security-csrf.test.mjs` 的
//      EXPECTED_SIDE_EFFECT_GETS 字面量 pin 里 → 红，并在报错里给出模块、行号、
//      命中的写动词。pin 列表是加载/解析 csrf 测试源码得到的，不复制第二份，
//      避免两份清单悄悄漂移。
//
// 另有三条防「假绿」的自证（全部在内存里篡改源码字符串，不碰产品代码/测试）：
//   * 往只读 GET 处理器里注入 `await store.save()` → 必须报红（当前不报）；
//   * 往 `!== 'POST'` 的写路由里注入写动词 → 必须不报（GET 到不了）；
//   * 从 pin 集合里删掉一条当前命中的路径 → 同一次扫描必须因此变红。
// 还有一条静态清单交叉验证：用真实的 `createRoutes()`（inert 服务代理，不连
// 任何真实资源）注册出的路径集合必须全部被上面的静态解析覆盖，且 methods
// 声明一致 —— 新增路由若用了本解析器没覆盖的写法，这里会先红。
//
// 已知边界（不假装覆盖）：本门禁只认得「写动词形状」的副作用。像
// `/workspaces?refresh=1` 这种调用服务（同一次采样、重探测）但是文本里没有写
// 动词的 GET，仍靠 `SIDE_EFFECT_GETS` 的人工登记；新路由作者仍必须自己判断。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { SIDE_EFFECT_GETS, createRoutes } from '../lib/routes.js'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..')

/** `import { registerXxxRoutes } from './routes/xxx.js'` lines of the registry. */
const REGISTRY_IMPORT = /^import \{ (register\w+Routes) \} from '(\.\/routes\/[\w-]+\.js)'$/gmu

/**
 * The audited write-verb list from W7A §2 item 6. A hit means the GET handler
 * text itself performs a state write (or starts/stops a long-lived service).
 * Keep this list narrow: broad verbs such as `write(` would flag response
 * streaming, and this gate is only as good as its signal-to-noise ratio.
 */
const WRITE_VERB = /\b(?:store\s*\.\s*save|saveSoon|patchHost|patchWorkspace|upsertHost|removeHost|persist\w*\s*\(|\.start\s*\(|\.stop\s*\()/gu

// ---------------------------------------------------------------------------
// Minimal JS tokenizer helpers (comments / strings / template literals).
//
// The route modules are hand-written, so a real parser is overkill; but regex
// literals such as `/^[0-7]{1,4}$/` put braces inside strings the brace scanner
// would otherwise count. `regexAllowedAfter` implements the standard heuristic
// (a `/` after an operator/keyword starts a regex, after an identifier it is a
// division) so those literals are skipped as units.
// ---------------------------------------------------------------------------

function regexAllowedAfter(text, at) {
  let index = at - 1
  while (index >= 0 && /\s/u.test(text[index])) index -= 1
  if (index < 0) return true
  if ('(,=:[!&|?{};+-*%~^<>'.includes(text[index])) return true
  const word = /([A-Za-z_$][\w$]*)$/u.exec(text.slice(Math.max(0, index - 12), index + 1))
  return word !== null && ['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'yield', 'await'].includes(word[1])
}

/** Skip one quoted string starting at `at` (text[at] is the quote); returns the closing index. */
function skipString(text, at) {
  const quote = text[at]
  let index = at + 1
  while (index < text.length) {
    if (text[index] === '\\') {
      index += 2
      continue
    }
    if (text[index] === quote) return index
    index += 1
  }
  return text.length
}

/** Skip one regex literal starting at `at` (text[at] is `/`); returns the closing index. */
function skipRegex(text, at) {
  let index = at + 1
  let inClass = false
  while (index < text.length) {
    const character = text[index]
    if (character === '\\') {
      index += 2
      continue
    }
    if (character === '[') inClass = true
    else if (character === ']') inClass = false
    else if (character === '/' && !inClass) return index
    else if (character === '\n') return index - 1
    index += 1
  }
  return text.length
}

/**
 * Skip comments, strings and regex literals from `at` until a structural
 * character is reached. Returns the next structural index.
 */
function nextStructural(text, at) {
  let index = at
  while (index < text.length) {
    const character = text[index]
    if (character === "'" || character === '"' || character === '`') {
      index = skipString(text, index) + 1
      continue
    }
    if (character === '/' && text[index + 1] === '/') {
      while (index < text.length && text[index] !== '\n') index += 1
      continue
    }
    if (character === '/' && text[index + 1] === '*') {
      index = text.indexOf('*/', index + 2)
      if (index < 0) return text.length
      index += 2
      continue
    }
    if (character === '/' && regexAllowedAfter(text, index)) {
      index = skipRegex(text, index) + 1
      continue
    }
    return index
  }
  return text.length
}

/** Index of the bracket matching `text[open]` (`(`/`{`/`[`), skipping comments/strings/regex. */
function matchingBracket(text, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' }
  const openCharacter = text[open]
  const closeCharacter = pairs[openCharacter]
  if (closeCharacter === undefined) return -1
  let depth = 0
  let index = open
  while (index < text.length) {
    index = nextStructural(text, index)
    if (index >= text.length) return -1
    const character = text[index]
    if (character === openCharacter) depth += 1
    else if (character === closeCharacter) {
      depth -= 1
      if (depth === 0) return index
    }
    index += 1
  }
  return -1
}

/** Split a comma-separated argument list at top level; returns raw trimmed text. */
function splitArguments(text) {
  const args = []
  let depth = 0
  let start = 0
  let index = 0
  while (index < text.length) {
    const structural = nextStructural(text, index)
    if (structural >= text.length) break
    index = structural
    const character = text[index]
    if ('([{'.includes(character)) depth += 1
    else if (')]}'.includes(character)) depth -= 1
    else if (character === ',' && depth === 0) {
      args.push(text.slice(start, index).trim())
      start = index + 1
    }
    index += 1
  }
  args.push(text.slice(start).trim())
  return args
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

// ---------------------------------------------------------------------------
// Route inventory: parse the two registration shapes the modules use.
//
//   A) `route('/ssh-remote/hosts', async (req, res) => { ... })`  (9 modules)
//   B) a `const routes = [{ path, methods, handler }]` table forwarded with
//      `register.route(item.path, item.handler, item.methods)`  (5 modules)
// ---------------------------------------------------------------------------

const STRING_LITERAL = /^'([^']*)'$/u

/** Paths/methods/handler text for every route registered by one module source. */
export function collectRouteEntries(source) {
  const entries = []
  const prefixMatch = /const PREFIX = '([^']*)'/u.exec(source)
  const prefix = prefixMatch ? prefixMatch[1] : null

  let match
  const direct = /(?<![\w$.])route\(\s*'/gu
  while ((match = direct.exec(source)) !== null) {
    const open = source.indexOf('(', match.index)
    const close = matchingBracket(source, open)
    if (close < 0) continue
    const args = splitArguments(source.slice(open + 1, close))
    const path = STRING_LITERAL.exec(args[0])?.[1]
    if (!path) continue
    const methods = args[2]
      ? [...args[2].matchAll(/'([A-Z]+)'/gu)].map((method) => method[1])
      : null
    entries.push({ path, methods, handler: args[1] ?? '', line: lineOf(source, match.index) })
  }

  const descriptor = /^ {6}path: (.+),\n {6}methods: (\[[^\]]*\]),\n {6}handler: /gmu
  while ((match = descriptor.exec(source)) !== null) {
    const handlerStart = descriptor.lastIndex
    const rest = source.slice(handlerStart)
    const closeMatch = /^ {4}\},?$/mu.exec(rest)
    let rawPath = match[1].trim()
    if (rawPath === 'PREFIX') {
      if (prefix === null) continue
      rawPath = prefix
    } else if (rawPath.startsWith('`${PREFIX}')) {
      if (prefix === null) continue
      rawPath = rawPath.replace(/^`\$\{PREFIX\}/u, prefix).replace(/`$/u, '')
    } else {
      rawPath = STRING_LITERAL.exec(rawPath)?.[1] ?? null
    }
    if (!rawPath) continue
    entries.push({
      path: rawPath,
      methods: [...match[2].matchAll(/'([A-Z]+)'/gu)].map((method) => method[1]),
      handler: source.slice(handlerStart, closeMatch ? handlerStart + closeMatch.index : source.length),
      line: lineOf(source, match.index)
    })
  }
  return entries
}

// ---------------------------------------------------------------------------
// GET reachability of one handler text.
// ---------------------------------------------------------------------------

/** The `req.method` comparisons of a handler, in source order. */
function methodComparisons(text) {
  return [...text.matchAll(/req\.method\s*(===|!==)\s*'([A-Z]+)'/gu)].map((match) => ({
    end: match.index + match[0].length,
    index: match.index,
    method: match[2],
    operator: match[1]
  }))
}

/** Index just past the closing `)` of the `if (...)` condition containing `from`. */
function conditionEnd(text, from) {
  let depth = 0
  let index = from
  while (index < text.length) {
    index = nextStructural(text, index)
    if (index >= text.length) return text.length
    const character = text[index]
    if (character === '(') depth += 1
    else if (character === ')') {
      if (depth === 0) return index + 1
      depth -= 1
    }
    index += 1
  }
  return text.length
}

/** Index just past the statement controlled by an `if (...)` guard. */
function controlledEnd(text, from) {
  let index = from
  while (index < text.length && /\s/u.test(text[index])) index += 1
  if (text[index] === '{') {
    const close = matchingBracket(text, index)
    return close < 0 ? text.length : close + 1
  }
  if (text.startsWith('return', index)) {
    let cursor = index
    while (cursor < text.length) {
      const character = text[cursor]
      if (character === "'" || character === '"' || character === '`') {
        cursor = skipString(text, cursor) + 1
        continue
      }
      if (character === '/' && (text[cursor + 1] === '/' || text[cursor + 1] === '*')) {
        cursor = nextStructural(text, cursor)
        continue
      }
      if (character === '(' || character === '[' || character === '{') {
        const close = matchingBracket(text, cursor)
        if (close < 0) return text.length
        cursor = close
      } else if (character === '\n' || character === ';') {
        return cursor + 1
      }
      cursor += 1
    }
    return text.length
  }
  // Any other single statement: run to the end of the line.
  const lineEnd = text.indexOf('\n', index)
  return lineEnd < 0 ? text.length : lineEnd + 1
}

/** Text after a guard's `{ ... }` block or its `return ...` statement. */
function textAfterGuard(text, from) {
  return text.slice(controlledEnd(text, conditionEnd(text, from)))
}

/**
 * The text a GET request really executes for a handler, or `null` when a
 * non-GET guard rejects the verb before any work.
 */
export function getReachableText(handler) {
  const comparisons = methodComparisons(handler)
  if (comparisons.length === 0) return handler
  const equalityGet = comparisons.find((row) => row.operator === '===' && row.method === 'GET')
  const inequalityGet = comparisons.find((row) => row.operator === '!==' && row.method === 'GET')
  const nonGetGuard = comparisons.find((row) => row.operator === '!==' && row.method !== 'GET')
  // `if (req.method !== 'POST') return 405`: GET is answered before the body runs.
  if (!equalityGet && !inequalityGet && nonGetGuard) return null
  // `if (req.method !== 'GET') return 405`: GET passes; the rest of the body is GET code.
  if (inequalityGet && (equalityGet === undefined || inequalityGet.index < equalityGet.index)) {
    return textAfterGuard(handler, inequalityGet.end)
  }
  if (equalityGet) {
    const bodyStart = conditionEnd(handler, equalityGet.end)
    let index = bodyStart
    while (index < handler.length && /\s/u.test(handler[index])) index += 1
    if (handler[index] === '{') {
      const close = matchingBracket(handler, index)
      if (close < 0) return handler.slice(index)
      const block = handler.slice(index + 1, close)
      const tail = handler.slice(close + 1)
      // A branch that returns leaves GET there; a branch without a return
      // falls through to the code after the if/else chain.
      return /(?:return|throw)\b/u.test(block) ? block : block + tail
    }
    // Block-less `if (req.method === 'GET') return await handleGet(...)`: the
    // GET executes that one controlled statement, then the tail unless it returned.
    const bodyEnd = controlledEnd(handler, index)
    const statement = handler.slice(bodyStart, bodyEnd)
    const fallsThrough = !/(?:^|[\s{;])(?:return|throw)\b/u.test(statement)
    return fallsThrough ? statement + handler.slice(bodyEnd) : statement
  }
  // Only non-GET equality branches (`if (req.method === 'POST')`): GET skips a
  // braced branch and runs the tail. Recover the tail when the shape is simple;
  // otherwise stay conservative and scan the whole body instead of missing a write.
  if (comparisons.length === 1) {
    const tailStart = controlledEnd(handler, conditionEnd(handler, comparisons[0].end))
    const tail = handler.slice(tailStart)
    let next = 0
    while (next < tail.length && /\s/u.test(tail[next])) next += 1
    if (!tail.startsWith('else', next)) {
      return handler.slice(0, comparisons[0].index) + tail
    }
  }
  return handler
}

// ---------------------------------------------------------------------------
// Delegated handlers: `route(path, (req, res) => handleFoo(deps, req, res))`
// hides the real body in a same-module function. Resolve those bodies so a
// GET route that delegates into a writing helper is still caught. A delegated
// body with its own non-GET guard is itself filtered by getReachableText.
// ---------------------------------------------------------------------------

const FUNCTION_HEAD = /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/u
const ARROW_HEAD = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/u

/** Body text of a function declared in the same module source, or null. */
function functionBody(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const fn = new RegExp(`(?:export\\s+)?(?:async\\s+)?function\\s+${escaped}\\s*\\(`, 'u').exec(source)
  if (fn) {
    const brace = source.indexOf('{', fn.index + fn[0].length)
    if (brace < 0) return null
    const close = matchingBracket(source, brace)
    return close < 0 ? null : source.slice(brace + 1, close)
  }
  const arrow = new RegExp(`(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s*)?\\(`, 'u').exec(source)
  if (!arrow) return null
  const afterParams = matchingBracket(source, source.indexOf('(', arrow.index + arrow[0].length - 1))
  if (afterParams < 0) return null
  const arrowAt = source.indexOf('=>', afterParams)
  if (arrowAt < 0) return null
  let index = arrowAt + 2
  while (index < source.length && /\s/u.test(source[index])) index += 1
  if (source[index] === '{') {
    const close = matchingBracket(source, index)
    return close < 0 ? null : source.slice(index + 1, close)
  }
  // Expression-bodied arrow: take the rest of the line.
  const lineEnd = source.indexOf('\n', index)
  return source.slice(index, lineEnd < 0 ? source.length : lineEnd)
}

const CALLABLE = /\b([A-Za-z_$][\w$]*)\s*\(/gu

/**
 * Append the bodies of same-module functions called by `text` (up to a depth
 * limit), then return the GET-reachable portion. Recursive because a delegated
 * body may call another helper (`handleKnownHostsRead` → `buildKnownHostsReport`).
 */
function reachableHandlerText(source, handler, depth = 0) {
  const reachable = getReachableText(handler)
  if (reachable === null) return null
  if (depth >= 3) return reachable
  const names = []
  for (const match of reachable.matchAll(CALLABLE)) {
    const name = match[1]
    if (!names.includes(name)) names.push(name)
  }
  let expanded = reachable
  for (const name of names) {
    const body = functionBody(source, name)
    if (body === null) continue
    const nested = reachableHandlerText(source, body, depth + 1)
    if (nested !== null) expanded += `\n${nested}`
  }
  return expanded
}

// ---------------------------------------------------------------------------
// The scanner + the pinned list.
// ---------------------------------------------------------------------------

/**
 * Scan a map of route-module sources. Returns every parsed entry (for the
 * inventory cross-check) and the findings: GET-reachable entries whose text
 * contains a write verb.
 */
export function scanRouteSources(sources) {
  const entries = []
  const findings = []
  for (const [file, source] of Object.entries(sources)) {
    for (const entry of collectRouteEntries(source)) {
      entries.push({ file, ...entry })
      if (Array.isArray(entry.methods) && !entry.methods.includes('GET')) continue
      const text = reachableHandlerText(source, entry.handler)
      if (text === null) continue
      const verbs = [...new Set([...text.matchAll(WRITE_VERB)].map((match) => match[0]))]
      if (verbs.length === 0) continue
      findings.push({ file, line: entry.line, path: entry.path, methods: entry.methods, verbs })
    }
  }
  return { entries, findings }
}

/** The audited literal pin list from the CSRF test, parsed not duplicated. */
export function pinnedSideEffectGets() {
  const source = readFileSync(join(here, '0.6.0-security-csrf.test.mjs'), 'utf8')
  const block = /const EXPECTED_SIDE_EFFECT_GETS = \[([\s\S]*?)\n\]/u.exec(source)
  assert.ok(block, 'EXPECTED_SIDE_EFFECT_GETS literal not found in test/0.6.0-security-csrf.test.mjs')
  return [...block[1].matchAll(/'([^']+)'/gu)].map((match) => match[1])
}

function routeModules() {
  const registry = readFileSync(join(repo, 'lib/routes.js'), 'utf8')
  const modules = []
  let match
  while ((match = REGISTRY_IMPORT.exec(registry)) !== null) {
    modules.push({ file: match[2].replace(/^\.\//u, 'lib/'), symbol: match[1] })
  }
  return modules
}

function liveSources(modules = routeModules()) {
  const sources = {}
  for (const module of modules) sources[module.file] = readFileSync(join(repo, module.file), 'utf8')
  return sources
}

/** Paths createRoutes() really registers with inert services (no I/O). */
function dynamicRouteInventory() {
  const inert = new Proxy(function () {}, { get: () => inert, apply: () => inert })
  return createRoutes({
    store: inert,
    pool: inert,
    manager: inert,
    jobs: inert,
    bridge: inert,
    terminal: inert,
    forwards: inert,
    editor: inert,
    transfer: inert,
    log: () => {}
  })
}

function formatFinding(finding) {
  return `${finding.path} (${finding.file}:${finding.line}) write verbs: ${finding.verbs.join(', ')}`
}

/**
 * Findings whose path is not in the pin list. This is the red condition: an
 * unpinned GET with write verbs.
 */
export function unpinnedFindings(findings, pinned) {
  const pinnedSet = new Set(pinned)
  return findings.filter((finding) => !pinnedSet.has(finding.path))
}

// ---------------------------------------------------------------------------
// Live gate.
// ---------------------------------------------------------------------------

test('W7B GET side effects: all 14 route modules are parsed and match createRoutes()', () => {
  const modules = routeModules()
  assert.equal(modules.length, 14, `the route registry must list 14 modules, found ${modules.length}`)

  const sources = liveSources(modules)
  const { entries } = scanRouteSources(sources)
  assert.ok(entries.length >= 60, `expected the full route inventory, parsed only ${entries.length} entries`)

  // Every module must contribute at least one route; a parser blind spot that
  // silently skipped a whole file would otherwise pass the empty-findings test.
  for (const module of modules) {
    const parsed = entries.filter((entry) => entry.file === module.file)
    assert.ok(parsed.length > 0, `${module.file} is imported by lib/routes.js but no route was parsed from it`)
  }

  // Static parser vs. the real registration table: every path createRoutes()
  // registers must be visible to the scanner, with the same methods. A route
  // written in a shape this parser does not understand turns red here instead
  // of silently escaping the side-effect gate.
  const dynamic = dynamicRouteInventory()
  assert.ok(dynamic.length >= 60, `expected the full route table, got ${dynamic.length} routes`)
  const byPath = new Map()
  for (const entry of entries) {
    const list = byPath.get(entry.path) ?? []
    list.push(entry)
    byPath.set(entry.path, list)
  }
  const missing = []
  const methodDrift = []
  for (const route of dynamic) {
    const parsed = byPath.get(route.path)
    if (!parsed) {
      missing.push(route.path)
      continue
    }
    const expectedMethods = Array.isArray(route.methods) ? route.methods : null
    const agrees = parsed.some((entry) => JSON.stringify(entry.methods) === JSON.stringify(expectedMethods))
    if (!agrees) methodDrift.push(`${route.path}: createRoutes=${JSON.stringify(expectedMethods)} parser=${JSON.stringify(parsed.map((entry) => entry.methods))}`)
  }
  assert.deepEqual(missing, [], `route(s) registered by createRoutes() are invisible to the static scanner: ${missing.join(', ')}`)
  assert.deepEqual(methodDrift, [], `route method declarations disagree between createRoutes() and the static parser:\n${methodDrift.join('\n')}`)

  // Sanity: the two shapes are really both exercised.
  const explicit = entries.filter((entry) => Array.isArray(entry.methods))
  const implicit = entries.filter((entry) => entry.methods === null)
  assert.ok(explicit.length > 0, 'no route declared explicit methods; the descriptor parser is not exercised')
  assert.ok(implicit.length > 0, 'no historical route without methods; the guard parser is not exercised')
})

test('W7B GET side effects: no GET handler outside SIDE_EFFECT_GETS contains a write verb', () => {
  const pinned = pinnedSideEffectGets()
  assert.equal(pinned.length, 10, `expected the audited pin list of 10 side-effect GETs, parsed ${pinned.length}`)
  assert.deepEqual(
    pinned.filter((path) => !path.startsWith('/ssh-remote/')),
    [],
    'the pin list must only contain canonical /ssh-remote/ paths'
  )

  const { findings } = scanRouteSources(liveSources())
  const unpinned = unpinnedFindings(findings, pinned)
  assert.deepEqual(
    unpinned.map(formatFinding),
    [],
    'a GET handler gained a write verb without being pinned as a side-effect GET.\n'
    + 'If the GET really changes state, add it to SIDE_EFFECT_GETS in lib/routes.js, to the\n'
    + 'EXPECTED_SIDE_EFFECT_GETS literal in test/0.6.0-security-csrf.test.mjs, and to the\n'
    + 'split mirror packages/host-core/route-carriers.js (parity gate). If the handler only\n'
    + 'runs for another verb, move the write behind an early `if (req.method !== \'GET\')` guard.\n'
    + `unpinned finding(s):\n${unpinned.map(formatFinding).join('\n')}`
  )

  // Every detected side effect must also be in the live guard set, so the pin
  // literal and the runtime set cannot disagree in a way only this gate sees.
  for (const finding of findings) {
    assert.equal(
      SIDE_EFFECT_GETS.has(finding.path),
      true,
      `${finding.path} has a write-verb GET but is not in lib/routes.js SIDE_EFFECT_GETS`
    )
  }
})

// ---------------------------------------------------------------------------
// Anti-fake-green: the detector must actually turn red on the planted shapes.
// All mutations are in-memory strings; nothing on disk is touched.
// ---------------------------------------------------------------------------

/** Replace exactly one occurrence, asserting it was present. */
function inject(sources, file, needle, replacement) {
  const next = { ...sources }
  const source = next[file]
  assert.ok(source !== undefined, `unknown module ${file}`)
  assert.ok(source.includes(needle), `planting failed: ${file} does not contain ${JSON.stringify(needle)}`)
  next[file] = source.replace(needle, replacement)
  return next
}

test('W7B GET side effects: planting a write in a read-only GET turns the gate red', () => {
  const sources = liveSources()
  const pinned = pinnedSideEffectGets()
  const baseline = scanRouteSources(sources)

  // Control: the real source has no finding for this read-only GET.
  assert.equal(
    baseline.findings.some((finding) => finding.path === '/ssh-remote/hosts'),
    false,
    'control failed: /ssh-remote/hosts is already flagged before planting'
  )

  // Plant `await store.save()` as the first statement of the GET body.
  const planted = inject(
    sources,
    'lib/routes/hosts.js',
    "  route('/ssh-remote/hosts', async (req, res) => {\n    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })",
    "  route('/ssh-remote/hosts', async (req, res) => {\n    if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method not allowed' })\n    await store.save()"
  )
  const { findings } = scanRouteSources(planted)
  const hits = findings.filter((finding) => finding.path === '/ssh-remote/hosts')
  assert.equal(hits.length, 1, `planted GET write was not detected; findings: ${JSON.stringify(findings)}`)
  assert.ok(hits[0].verbs.includes('store.save'), `expected the store.save verb, got ${hits[0].verbs.join(', ')}`)
  // And it is red relative to the audit pin list.
  assert.deepEqual(
    unpinnedFindings(findings, pinned).map((finding) => finding.path),
    ['/ssh-remote/hosts'],
    'the planted GET write must be reported as unpinned'
  )
})

test('W7B GET side effects: writes behind a non-GET guard are not flagged', () => {
  const sources = liveSources()
  const baseline = scanRouteSources(sources)
  const postOnly = baseline.entries.filter((entry) => entry.path === '/ssh-remote/hosts/save')
  assert.equal(postOnly.length, 1, 'expected /ssh-remote/hosts/save to be parsed once')

  // The write route already contains `upsertHost`; the gate must not call it.
  assert.equal(
    baseline.findings.some((finding) => finding.path === '/ssh-remote/hosts/save'),
    false,
    'a POST-only route was misclassified as a GET side effect'
  )

  // Plant an extra write verb into the same POST-only handler and re-check.
  const planted = inject(
    sources,
    'lib/routes/hosts.js',
    "      const saved = await store.upsertHost(body.host || {})",
    "      await store.save()\n      const saved = await store.upsertHost(body.host || {})"
  )
  const { findings } = scanRouteSources(planted)
  assert.equal(
    findings.some((finding) => finding.path === '/ssh-remote/hosts/save'),
    false,
    'a write inside a `req.method !== \'POST\'` guard must not be treated as GET-reachable'
  )
})

test('W7B GET side effects: the detector covers all audited verbs and delegating handlers', () => {
  const pinned = pinnedSideEffectGets()
  const sources = liveSources()

  // Exercise every audited verb on a synthetic GET route (one route per verb),
  // plus a delegate whose body contains the write.
  const verbs = ['store.save()', 'store.saveSoon()', 'store.patchHost(id, {})', 'store.patchWorkspace(id, {})',
    'store.upsertHost({})', 'store.removeHost(id)', 'persistKnownHosts()', 'forwards.start(host, rule)',
    'terminal.stop(id)']
  const synthetic = [
    'function handleProbe(store) {',
    '  return store.save()',
    '}',
    'export function registerSyntheticRoutes({ route }) {',
    ...verbs.map((verb, index) => `  route('/ssh-remote/probe-${index}', async (req, res) => {\n    if (req.method !== 'GET') return res.end('no')\n    await ${verb}\n    return res.end('ok')\n  })`),
    "  route('/ssh-remote/probe-delegate', async (req, res) => {\n    if (req.method !== 'GET') return res.end('no')\n    return handleProbe(store)\n  })",
    "  route('/ssh-remote/probe-post', async (req, res) => {\n    if (req.method !== 'POST') return res.end('no')\n    await store.save()\n    return res.end('ok')\n  })",
    "  route('/ssh-remote/probe-get-branch', async (req, res) => {\n    if (req.method === 'GET') { await store.save() }\n    return res.end('ok')\n  })",
    "  route('/ssh-remote/probe-post-branch', async (req, res) => {\n    if (req.method === 'POST') { await store.save() }\n    return res.end('ok')\n  })",
    '}'
  ].join('\n')

  const { findings } = scanRouteSources({ 'lib/routes/synthetic.js': synthetic })
  const flagged = new Set(findings.map((finding) => finding.path))
  for (let index = 0; index < verbs.length; index += 1) {
    assert.equal(flagged.has(`/ssh-remote/probe-${index}`), true, `verb ${verbs[index]} was not detected`)
  }
  assert.equal(flagged.has('/ssh-remote/probe-delegate'), true, 'a write in a delegated GET handler was not detected')
  assert.equal(flagged.has('/ssh-remote/probe-get-branch'), true, 'a write in the GET branch was not detected')
  assert.equal(flagged.has('/ssh-remote/probe-post'), false, 'a POST-only route must not be flagged')
  assert.equal(flagged.has('/ssh-remote/probe-post-branch'), false, 'a write in the POST branch must not be flagged')
  // All synthetic routes are unpinned, so the red condition is exactly the flagged set.
  assert.deepEqual(
    unpinnedFindings(findings, pinned).map((finding) => finding.path).sort(),
    [...flagged].sort(),
    'unpinnedFindings must mirror the flagged paths for synthetic routes'
  )

  // Live detector stays green on the real sources (no accidental plant).
  const live = scanRouteSources(sources)
  assert.deepEqual(unpinnedFindings(live.findings, pinned).map(formatFinding), [])
})

test('W7B GET side effects: a missing pin entry makes the same scan red (self-proof)', () => {
  const pinned = pinnedSideEffectGets()
  const { findings } = scanRouteSources(liveSources())
  assert.equal(findings.length > 0, true, 'live scan found no write-verb GET at all; the detector is not observing the routes')

  // In-memory tamper: drop one pinned path from the pin list. The live code is
  // untouched; the scan must now report that route as an unpinned side effect,
  // proving the verdict depends on the audited pin list (not on a subset).
  const target = findings[0].path
  assert.equal(pinned.includes(target), true, `expected ${target} to be a pinned side-effect GET`)
  const tampered = pinned.filter((path) => path !== target)
  assert.deepEqual(
    unpinnedFindings(findings, tampered).map((finding) => finding.path),
    [target],
    'removing the pin entry did not turn the finding red; the gate is not pin-driven'
  )
})
