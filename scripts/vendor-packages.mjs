// 生成各拆分包自包含所需的 vendored 主机侧代码。
//
// 生成的 `packages/<pkg>/vendor/**` 是**产物**：唯一事实源是仓库根的 `lib/`。
// 要改这些文件的行为，必须先改 `lib/` 里的同名文件，再重新运行：
//
//   node scripts/vendor-packages.mjs
//
// vendor/ 里的文件顶部会被加一行 ASCII banner，其余字节与 `lib/` 源文件完全
// 一致（脚本里会做逐字节断言，手改 vendor 会被下一次运行覆盖）。因此：
// **不要把 vendor 里的文件当作源码手改**，也不要让别的包 import 它。
//
// 本文件同时导出 PACKAGES / closure / renderVendored / walkJs 给
// test/vendor-freshness.test.mjs 复用（门禁与生成器共用同一份逻辑）。**只有直接
// 运行本脚本才会写盘**；被其他模块 import 时不会重新生成 vendor。
//
// 工作方式：每个包的入口清单是下方 PACKAGES 数据表里的 `entries`（相对 lib/
// 的路径）。脚本从入口出发解析相对 import 求**传递闭包**，按与 `lib/` 相同的
// 相对布局写入 `packages/<pkg>/vendor/`。保持相对布局意味着闭包内部文件之间
// 的 `./x.js` / `../y.js` import 原样可用，不需要改写闭包内的任何一行。
//
// 解析覆盖四种写法：静态 `import ... from`、静态 `export ... from`、副作用
// `import '...'`、动态 `import('...')`；裸 `require('...')` 也当 import 处理
// （仓库当前是纯 ESM，但闭包里出现 require 时不能静默漏掉）。跨行 import
// block（import 与 from 之间夹多行绑定）同样能识别。
//
// 以下情况一律报错并以非零码退出，绝不静默跳过：
//   * 入口/闭包里的相对 import 解析到的文件不存在；
//   * 相对 import 不是 `.js` 文件或越出 `lib/`；
//   * 相对 import 形成环；
//   * 闭包里出现无法识别的相对说明符（例如漏解析的写法）。
//
// 非相对说明符（`node:` 内置、`ssh2` 等 npm 依赖）不会被复制，只会被记录并
// 打印出来，供人工核对包的 dependencies 是否齐。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const LIB = join(ROOT, 'lib')
const BANNER = (rel) => `// AUTO-GENERATED from lib/${rel} by scripts/vendor-packages.mjs - do not edit by hand.`

// 每个包从哪些 lib/ 模块出发。入口清单是显式数据，不靠扫描每个包的 import 反推：
// 包源码改成 `./vendor/...` 之后，这个清单就是唯一事实源，新增依赖必须同步这里。
// 导出给 test/vendor-freshness.test.mjs 用，保证门禁与生成器读的是同一份清单。
export const PACKAGES = [
  {
    name: 'host-core',
    dir: 'packages/host-core',
    entries: [
      'errors.js',
      'util.js',
      'connection-route.js',
      'http-routes.js',
      'store.js',
      'ssh.js',
      'targets.js',
      'remote.js',
      'jobs.js'
    ]
  },
  {
    name: 'terminal',
    dir: 'packages/terminal',
    // `util.js` is vendored for the same reason as in host-core: the package
    // needs the redaction helpers (`redactText`/`REDACTED_PATH`) for its Host log
    // sink (H-2), and the root `lib/` may not be imported at runtime.
    entries: ['http-routes.js', 'util.js']
  },
  {
    name: 'files',
    dir: 'packages/files',
    // `util.js` is vendored for the same reason as in host-core: the package
    // needs the redaction helpers (`redactText`/`REDACTED_PATH`) for its Host log
    // sink (H-2), and the root `lib/` may not be imported at runtime.
    entries: ['errors.js', 'http-routes.js', 'util.js']
  }
]

// 相对 import 的四种来源。绑定部分用 `[^'";]*?`（不含引号/分号）跨行匹配，
// 因此跨行 import block 也能命中；不会跨越字符串字面量（引号被排除）。
const STATIC_FROM = /(?:^|[;\s}])(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/gu
const SIDE_EFFECT_IMPORT = /(?:^|[;\s}])import\s*['"]([^'"]+)['"]/gu
const DYNAMIC_IMPORT = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/gu
const BARE_REQUIRE = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/gu

/** 去掉注释但保留字符串/模板字面量，避免把注释里的 `from '...'` 当成 import。 */
function stripComments(source) {
  let out = ''
  let i = 0
  while (i < source.length) {
    const c = source[i]
    const next = source[i + 1]
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (c === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      const quote = c
      out += c
      i += 1
      while (i < source.length) {
        const ch = source[i]
        out += ch
        i += 1
        if (ch === '\\') {
          if (i < source.length) out += source[i++]
          continue
        }
        if (ch === quote) break
      }
      continue
    }
    out += c
    i += 1
  }
  return out
}

/** 一个模块源文件里的全部 import 说明符（去重、保持出现顺序）。 */
function importSpecifiers(source) {
  const code = stripComments(source)
  const found = new Set()
  for (const pattern of [STATIC_FROM, SIDE_EFFECT_IMPORT, DYNAMIC_IMPORT, BARE_REQUIRE]) {
    for (const match of code.matchAll(pattern)) found.add(match[1])
  }
  return [...found]
}

/** 把相对说明符解析成 lib/ 内的 POSIX 相对路径，越界/非 .js 一律报错。 */
function resolveRelative(fromRel, spec) {
  if (!spec.endsWith('.js')) {
    throw new Error(`lib/${fromRel}: relative import '${spec}' is not a .js file; vendoring only copies .js modules`)
  }
  const target = posix.normalize(posix.join(posix.dirname(fromRel), spec))
  if (target === '..' || target.startsWith('../')) {
    throw new Error(`lib/${fromRel}: relative import '${spec}' escapes lib/ (resolved to ${target})`)
  }
  return target
}

/** 从入口出发求传递闭包；返回 rel -> { source: Buffer } 与外部说明符集合。 */
export function closure(pkg) {
  const modules = new Map()
  const done = new Set()
  const visiting = []
  const external = new Set()

  const visit = (rel, importedBy) => {
    if (done.has(rel)) return
    const index = visiting.indexOf(rel)
    if (index !== -1) {
      throw new Error(`import cycle: ${[...visiting.slice(index), rel].join(' -> ')}`)
    }
    const absolute = join(LIB, ...rel.split('/'))
    if (!existsSync(absolute) || !statSync(absolute).isFile()) {
      throw new Error(`missing module lib/${rel}${importedBy ? ` (imported by lib/${importedBy})` : ' (listed in PACKAGES entries)'}`)
    }
    const source = readFileSync(absolute)
    visiting.push(rel)
    for (const spec of importSpecifiers(source.toString('utf8'))) {
      if (!spec.startsWith('.')) {
        external.add(spec)
        continue
      }
      const target = resolveRelative(rel, spec)
      visit(target, rel)
    }
    visiting.pop()
    done.add(rel)
    modules.set(rel, { source })
  }

  for (const entry of pkg.entries) visit(posix.normalize(entry), null)
  return { modules, external }
}

/** 递归列出目录下的 .js 文件，返回相对该目录的 POSIX 路径。 */
export function walkJs(dir, base = dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const absolute = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkJs(absolute, base))
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      out.push(relative(base, absolute).split(sep).join('/'))
    }
  }
  return out
}

/** 删除 vendor 下已不在闭包里的旧文件（否则 lib/ 删除模块后产物会留垃圾）。 */
function removeStale(vendorDir, expected) {
  const removed = []
  for (const rel of walkJs(vendorDir)) {
    if (expected.has(rel)) continue
    unlinkSync(join(vendorDir, ...rel.split('/')))
    removed.push(rel)
  }
  // 清掉因此变空的目录（自底向上），vendor 根目录保留。
  const prune = (dir) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) prune(join(dir, entry.name))
    }
    if (dir !== vendorDir && readdirSync(dir).length === 0) rmSync(dir, { recursive: true, force: true })
  }
  prune(vendorDir)
  return removed
}

/**
 * 生成一个 vendored 文件的完整字节：一行 ASCII banner + 与 lib/ 源文件完全相同的字节。
 *
 * 生成（writeVendor）与新鲜度门禁（test/vendor-freshness.test.mjs）都调用这一份逻辑，
 * 这样「生成出来长什么样」和「门禁要求长什么样」永远一致，不会各写一套后悄悄漂移。
 * 同时断言：banner 必须是纯 ASCII，且去掉首行后与源字节逐字节相等。
 */
export function renderVendored(rel, source) {
  if (!Buffer.isBuffer(source)) throw new TypeError(`renderVendored expects a Buffer for lib/${rel}`)
  const banner = BANNER(rel)
  if (!/^[\x20-\x7e]+$/u.test(banner)) throw new Error(`banner for lib/${rel} is not ASCII: ${JSON.stringify(banner)}`)
  const body = Buffer.concat([Buffer.from(`${banner}\n`, 'utf8'), source])
  const newline = body.indexOf(0x0a)
  if (newline === -1 || !body.subarray(newline + 1).equals(source)) {
    throw new Error(`internal: banner round-trip mismatch for lib/${rel}`)
  }
  return body
}

/** 把一个已求好的闭包写入 vendor 并清理陈旧文件。返回统计。 */
function writeVendor({ pkg, modules, external }) {
  const vendorDir = join(ROOT, ...pkg.dir.split('/'), 'vendor')
  const expected = new Set(modules.keys())
  let written = 0
  let unchanged = 0
  let bytes = 0
  // 排序保证输出与写入顺序稳定、便于 diff。
  for (const rel of [...modules.keys()].sort()) {
    const source = modules.get(rel).source
    bytes += source.length
    const body = renderVendored(rel, source)
    const target = join(vendorDir, ...rel.split('/'))
    mkdirSync(dirname(target), { recursive: true })
    if (existsSync(target) && readFileSync(target).equals(body)) {
      unchanged += 1
      continue
    }
    writeFileSync(target, body)
    written += 1
  }
  const removed = removeStale(vendorDir, expected)
  return {
    name: pkg.name,
    entries: pkg.entries.length,
    files: modules.size,
    bytes,
    written,
    unchanged,
    removed,
    external: [...external].sort()
  }
}

const isBuiltin = (spec) => spec.startsWith('node:') || builtinModules.includes(spec)
const dependenciesOf = (pkg) => {
  const manifest = JSON.parse(readFileSync(join(ROOT, ...pkg.dir.split('/'), 'package.json'), 'utf8'))
  return [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})]
}

function main() {
  // 先对每个包求完闭包再写：任何一个包解析失败都不该留下半更新的 vendor/。
  const plans = PACKAGES.map((pkg) => ({ pkg, ...closure(pkg) }))
  const rows = []
  for (const plan of plans) {
    const stats = writeVendor(plan)
    const deps = dependenciesOf(plan.pkg)
    stats.undeclared = stats.external.filter((spec) => !isBuiltin(spec) && !deps.includes(spec))
    rows.push(stats)
  }

  const nameWidth = Math.max(...rows.map((row) => row.name.length), 'package'.length)
  const header = ['package', 'entries', 'files', 'bytes'].map((label) => label)
  console.log('vendor-packages: generated packages/<pkg>/vendor from lib/')
  console.log(
    `  ${header[0].padEnd(nameWidth)}  ${header[1].padStart(7)}  ${header[2].padStart(5)}  ${header[3].padStart(7)}  write/unchanged/removed`
  )
  for (const row of rows) {
    console.log(
      `  ${row.name.padEnd(nameWidth)}  ${String(row.entries).padStart(7)}  ${String(row.files).padStart(5)}  ${String(row.bytes).padStart(7)}  ${row.written}/${row.unchanged}/${row.removed.length}`
    )
  }
  for (const row of rows) {
    const npm = row.external.filter((spec) => !isBuiltin(spec))
    console.log(`  ${row.name} external: builtins=[${row.external.filter(isBuiltin).join(' ')}] npm=[${npm.join(' ')}]`)
    if (row.undeclared.length > 0) {
      console.error(`  ${row.name}: npm import(s) not declared in dependencies/peerDependencies: ${row.undeclared.join(', ')}`)
      process.exitCode = 1
    }
  }
  const totalFiles = rows.reduce((sum, row) => sum + row.files, 0)
  const totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0)
  console.log(`vendor-packages: ${rows.length} package(s), ${totalFiles} vendored module(s), ${totalBytes} byte(s)`)
}

// 只有直接运行 `node scripts/vendor-packages.mjs` 才写盘。被 import 时（例如
// test/vendor-freshness.test.mjs 复用 renderVendored）绝不能重写 vendor。
const executedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (executedDirectly) {
  try {
    main()
  } catch (error) {
    console.error(`vendor-packages: ${error.message}`)
    process.exitCode = 1
  }
}
