import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const patch = readFileSync(resolve(root, 'cordis.patch.yml'), 'utf8')
const entry = readFileSync(resolve(root, 'index.js'), 'utf8')

const id = '@looooong/dsh-ssh-core'
const legacyId = '@looooong/dsh-ssh'
const failures = []
const expect = (condition, message) => {
  if (!condition) failures.push(message)
}

expect(manifest.name === id, `package name must be ${id}`)
expect(manifest.exports?.['.'] === './index.js', 'exports[.] must point to ./index.js')
expect(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch must point to ./cordis.patch.yml')
expect(patch.includes(`id: '${id}'`), 'patch must insert the core package id')
expect(patch.includes(`name: '${id}'`), 'patch must insert the core package name')
expect(!new RegExp(`(?:id|name): ['"]${legacyId.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}['"]`, 'u').test(patch), 'patch must not insert the legacy Host row')
expect(!entry.includes('../../lib/index.js') && !entry.includes('legacyApply'), 'entry must not delegate the full legacy Host')
for (const file of ['shared-runtime.js', 'route-carriers.js', 'provider.js', 'facade.js', 'route-registry.js', 'terminal-access.js']) {
  expect(manifest.files?.includes(file), `manifest files must include ${file}`)
  const source = readFileSync(resolve(root, file), 'utf8')
  expect(source.length > 0, `${file} must exist`)
}
for (const file of ['shared-runtime.js', 'route-carriers.js', 'provider.js']) {
  expect(entry.includes(`from './${file}'`), `entry must compose ${file}`)
}
expect(entry.includes("desktop ? 'connection' : 'webServer'"), 'entry must require one platform carrier')
expect(!/isolate\s*:/u.test(patch), 'core row must retain the default Host realm')
expect(entry.includes("const name = '@looooong/dsh-ssh-core'"), 'entry must expose a unique package identity')
expect(entry.includes('export { name, inject, apply }'), 'entry must export Host plugin members')
expect(manifest.files?.includes('scripts/check.mjs'), 'manifest files must include the static check script')
if (failures.length) {
  console.error(failures.map((failure) => `FAIL: ${failure}`).join('\n'))
  process.exitCode = 1
} else {
  console.log(`host-core static checks passed (${id})`)
}
