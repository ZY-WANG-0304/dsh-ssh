// vendor 新鲜度门禁：packages/<pkg>/vendor/ 是 scripts/vendor-packages.mjs 的产物，
// 唯一事实源是仓库根的 lib/。如果有人改了 lib/ 却忘了重新生成，这里必须直接变红，
// 否则测试读的都是同一份旧副本、全部照绿，发布出去的包就是旧代码。
//
// 本测试只读、不写盘；生成与校验共用 scripts/vendor-packages.mjs 导出的同一份逻辑
// （renderVendored / closure / walkJs），避免「生成器改了、门禁还按老逻辑比对」。
import { readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import assert from 'node:assert/strict'

import { PACKAGES, closure, renderVendored, walkJs } from '../scripts/vendor-packages.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'))
const vendorDir = (pkg) => join(ROOT, ...pkg.dir.split('/'), 'vendor')
const vendorFile = (pkg, rel) => join(vendorDir(pkg), ...rel.split('/'))
const vendorPath = (pkg, rel) => `${pkg.dir}/vendor/${rel}`
const isBuiltin = (spec) => spec.startsWith('node:') || builtinModules.includes(spec)
const npmExternalOf = (plan) => [...plan.external].filter((spec) => !isBuiltin(spec)).sort()
const FIX = '修复：node scripts/vendor-packages.mjs'

// 三个包的闭包只读一次（纯读 lib/，不写盘）。
const PLANS = PACKAGES.map((pkg) => ({ pkg, ...closure(pkg) }))

for (const plan of PLANS) {
  const { pkg, modules } = plan

  test(`${pkg.name}: 每个 vendored 文件与根 lib/ 逐字节一致（vendor 是生成物）`, () => {
    const missing = []
    const drifted = []
    for (const [rel, { source }] of modules) {
      let actual
      try {
        actual = readFileSync(vendorFile(pkg, rel))
      } catch {
        missing.push(vendorPath(pkg, rel))
        continue
      }
      // renderVendored 就是生成器写盘时的同一份逻辑：banner + 源字节。
      if (!actual.equals(renderVendored(rel, source))) drifted.push(rel)
    }
    if (missing.length > 0) assert.fail(`以下 vendored 文件缺失（vendor 是生成物）：\n${missing.join('\n')}\n${FIX}`)
    if (drifted.length > 0) {
      assert.fail(
        `以下 vendored 文件与根 lib/ 不一致（vendor 是生成物，不能手改）。${FIX}\n` +
          drifted.map((rel) => `  ${vendorPath(pkg, rel)} 与 lib/${rel} 不一致`).join('\n')
      )
    }
  })

  test(`${pkg.name}: vendor 文件集合与闭包完全一致（无缺失、无 stale）`, () => {
    const expected = [...modules.keys()].sort()
    const actual = walkJs(vendorDir(pkg)).sort()
    const missing = expected.filter((rel) => !actual.includes(rel))
    const stale = actual.filter((rel) => !expected.includes(rel))
    if (missing.length === 0 && stale.length === 0) return
    assert.fail(
      `${pkg.dir}/vendor 的实际文件与闭包不一致（vendor 是生成物）。${FIX}\n` +
        `缺失：${missing.join(', ') || '(无)'}\n多出（stale）：${stale.join(', ') || '(无)'}`
    )
  })

  test(`${pkg.name}: 每个 vendored 文件首行 banner 严格符合格式且为纯 ASCII`, () => {
    for (const rel of modules.keys()) {
      const body = readFileSync(vendorFile(pkg, rel))
      const newline = body.indexOf(0x0a)
      assert.ok(newline !== -1, `${vendorPath(pkg, rel)} 没有首行 banner。${FIX}`)
      const banner = body.subarray(0, newline).toString('utf8')
      assert.equal(
        banner,
        `// AUTO-GENERATED from lib/${rel} by scripts/vendor-packages.mjs - do not edit by hand.`,
        `${vendorPath(pkg, rel)} 首行 banner 格式不对。${FIX}`
      )
      assert.match(banner, /^[\x20-\x7e]+$/u, `${vendorPath(pkg, rel)} 首行 banner 含非 ASCII 字符（中文/全角符号会带来编码风险）。${FIX}`)
    }
  })
}

test('三个包的 package.json files[] 都包含 "vendor"（否则 npm 打包会把 vendor 过滤掉）', () => {
  for (const pkg of PACKAGES) {
    const manifest = readJson(`${pkg.dir}/package.json`)
    assert.ok(Array.isArray(manifest.files), `${pkg.dir}/package.json 缺 files[]`)
    assert.ok(
      manifest.files.includes('vendor'),
      `${pkg.dir}/package.json 的 files[] 必须包含 "vendor"，否则发布出去的包会缺 vendor/。当前 files[]=${JSON.stringify(manifest.files)}`
    )
  }
})

test('host-core 的 ssh2 依赖与根 package.json 声明一致（闭包里的 ssh.js import 了它）', () => {
  const rootManifest = readJson('package.json')
  assert.equal(typeof rootManifest.dependencies?.ssh2, 'string', '根 package.json 缺 dependencies.ssh2')
  const hostCore = readJson('packages/host-core/package.json')
  assert.equal(
    hostCore.dependencies?.ssh2,
    rootManifest.dependencies.ssh2,
    `packages/host-core/package.json 的 dependencies.ssh2 必须与根 package.json 的 ssh2 声明字符串相等：` +
      `根=${JSON.stringify(rootManifest.dependencies.ssh2)}，包=${JSON.stringify(hostCore.dependencies?.ssh2)}`
  )
  const plan = PLANS.find((entry) => entry.pkg.name === 'host-core')
  const declared = [...Object.keys(hostCore.dependencies ?? {}), ...Object.keys(hostCore.peerDependencies ?? {})]
  const undeclared = npmExternalOf(plan).filter((spec) => !declared.includes(spec))
  assert.deepEqual(
    undeclared,
    [],
    `host-core 闭包 import 了未声明的 npm 依赖：${undeclared.join(', ')}。修复：在 packages/host-core/package.json 的 dependencies 声明`
  )
})

test('terminal / files 闭包没有 npm 依赖（除 node: 与内置外为空），无需新增 dependencies', () => {
  for (const name of ['terminal', 'files']) {
    const plan = PLANS.find((entry) => entry.pkg.name === name)
    assert.deepEqual(npmExternalOf(plan), [], `${name} 闭包出现 npm 依赖：${npmExternalOf(plan).join(', ')}。修复：在该包 package.json 声明依赖`)
  }
})
