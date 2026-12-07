// `node packages/files/scripts/build-client.mjs`: regenerate
// `packages/files/client.js` from `packages/files/client/*.js`.
//
// This is the package-local twin of `packages/terminal/scripts/build-client.mjs`
// (itself the twin of the repository root build): the browser bundle is a classic
// script with no bundler and no ES modules, so the hand-written source lives in
// `client/` as ordered text slices of that one file and this "build" is a
// deterministic concat in filename order.
//
// Differences from the terminal twin, all deliberate:
//   * no vendored dependency: the files UI ships no third-party code, so the
//     `@vendor:` / `@vendor-css:` marker pipeline is absent;
//   * the loader id is already the package id in 00-header.js, so there is no id
//     rewrite -- a stray aggregate id would be a bug, so it is asserted instead.
//
// Everything else matches the root build: the `// part:` header is build metadata
// and is dropped, whole-line comments are stripped from non-vendor parts, leading
// indentation is stripped from code lines (never from `*styles*` parts, whose
// template payload is data), and the bundle must be a classic script.
//
// Run it from anywhere; it resolves its own paths.
//
// `build({ output })` writes somewhere else than the committed
// `packages/files/client.js`; the artifact-freshness gate builds into a temp dir
// and byte-compares, so a test can prove the bundle is up to date without ever
// writing the tracked file (0.6.0 test-writes-repo fix).
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripCodeIndent, stripWholeLineComments } from '../../../scripts/build-client.mjs'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(packageDir, '../..')
const partsDir = path.join(packageDir, 'client')
const outputFile = path.join(packageDir, 'client.js')
const packageManifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const packageId = packageManifest.name
const HEADER = /^\/\/ part:\s*\S/u

function build({ output = outputFile, log = true } = {}) {
  const parts = readdirSync(partsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => entry.name)
    .sort()
  if (parts.length === 0) throw new Error(`no client source parts found at ${partsDir}`)

  const chunks = []
  for (const name of parts) {
    const input = readFileSync(path.join(partsDir, name), 'utf8')
    const newline = input.indexOf('\n')
    const firstLine = newline < 0 ? input : input.slice(0, newline)
    if (!HEADER.test(firstLine)) throw new Error(`${name}: missing // part: header`)
    let source = newline < 0 ? '' : input.slice(newline + 1)
    source = stripWholeLineComments(source, name)
    if (!/styles/u.test(name)) source = stripCodeIndent(source, name).text
    chunks.push(source)
  }

  let bundle = chunks.reduce((result, chunk) => {
    if (!result) return chunk
    return result.endsWith('\n') || chunk.startsWith('\n') ? result + chunk : `${result}\n${chunk}`
  }, '')
  if (!bundle.includes(`id: '${packageId}'`)) throw new Error(`files client loader id ${packageId} was not found`)
  writeFileSync(output, bundle, 'utf8')
  if (log) console.log(`built ${path.relative(root, output)} from ${parts.length} source parts, ${Buffer.byteLength(bundle)} bytes`)
  return { output, parts: parts.length, bytes: Buffer.byteLength(bundle) }
}

const executedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (executedDirectly) build()

export { build }
