// `node packages/client/scripts/build.mjs`: regenerate `packages/client/client.js`.
//
// The client package is still the complete monolith UI: it is the root
// `lib/client/*.js` bundle with the loader module id restamped to this package's
// id. The build is a deterministic concat in filename order with the same
// stripping rules as the root build (`// part:` headers dropped, whole-line
// comments stripped from non-vendor parts, code indentation stripped from
// non-stylesheet parts, vendored xterm bodies inlined from the root pin).
//
// `build({ output })` writes somewhere else than the committed
// `packages/client/client.js`; the artifact-freshness gate builds into a temp dir
// and byte-compares, so a test can prove the bundle is up to date without ever
// writing the tracked file (0.6.0 test-writes-repo fix).
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripCodeIndent, stripWholeLineComments } from '../../../scripts/build-client.mjs'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(packageDir, '../..')
const partsDir = path.join(root, 'lib', 'client')
const outputFile = path.join(packageDir, 'client.js')
const rootManifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const packageManifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const packageId = packageManifest.name
const sourcePackageId = '@looooong/dsh-ssh'
const vendorJs = /^(\s*)\/\/ @vendor: (\S+) (\S+)(?: as ([A-Za-z_$][\w$]*))?\s*$/u
const vendorCss = /^(\s*)\/\/ @vendor-css: (\S+) (\S+)\s*$/u
const cssPlaceholder = '__XTERM_CSS_BODY__'

function exactPin(name) {
  const value = rootManifest.devDependencies?.[name] ?? rootManifest.dependencies?.[name]
  if (typeof value !== 'string') throw new Error(`${name} has no root package pin`)
  return value
}

function readVendor(part, name, subpath) {
  const file = path.join(root, 'node_modules', name, subpath)
  if (!existsSync(file)) throw new Error(`${part}: missing vendored input node_modules/${name}/${subpath}`)
  const manifest = JSON.parse(readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'))
  const pin = exactPin(name)
  if (/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/u.test(pin) && manifest.version !== pin) {
    throw new Error(`${part}: ${name} version ${manifest.version} does not match root pin ${pin}`)
  }
  return { version: manifest.version, text: readFileSync(file, 'utf8') }
}

function rawTemplateBody(text) {
  let output = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '`') { output += "${'\\u0060'}"; continue }
    if (char === '\\') { output += "${'\\u005c'}"; continue }
    if (char === '$' && text[index + 1] === '{') { output += "${'\\u0024{'}"; index += 1; continue }
    output += char
  }
  return output
}

function wrapVendor(text, indent, pkg, subpath, binding, version) {
  const body = text.replace(/^\/\/# sourceMappingURL=.*$/gmu, '').replace(/\r\n/gu, '\n').trimEnd()
  return [
    `${indent}// vendored ${pkg}@${version} (${subpath}) -- MIT, see THIRD_PARTY_NOTICES.md`,
    `${indent}const ${binding} = (() => {`,
    `${indent}  const module = { exports: {} };`,
    `${indent}  const exports = module.exports;`,
    `${indent}  const self = globalThis;`,
    body,
    `${indent}  return module.exports;`,
    `${indent}})()`
  ].join('\n')
}

/** @returns {{ bundle: string, parts: number, vendors: string[] }} */
export function bundle() {
  const parts = readdirSync(partsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => entry.name)
    .sort()
  if (parts.length === 0) throw new Error(`no client source parts found at ${partsDir}`)

  const chunks = []
  const usedVendors = []
  for (const name of parts) {
    const input = readFileSync(path.join(partsDir, name), 'utf8')
    const newline = input.indexOf('\n')
    const firstLine = newline < 0 ? input : input.slice(0, newline)
    if (!/^\/\/ part:\s*\S/u.test(firstLine)) throw new Error(`${name}: missing // part: header`)
    let source = newline < 0 ? '' : input.slice(newline + 1)
    let cssMarker = null
    let vendoredPart = false
    const lines = source.split('\n').map((line) => {
      const js = vendorJs.exec(line)
      if (js) {
        vendoredPart = true
        const [, indent, pkg, subpath, explicitBinding] = js
        const binding = explicitBinding || `__vendor_${pkg.replace(/[^\w$]+/gu, '_')}_${path.basename(subpath).replace(/\W+/gu, '_')}`
        const vendor = readVendor(name, pkg, subpath)
        usedVendors.push(`${pkg}@${vendor.version}`)
        return wrapVendor(vendor.text, indent, pkg, subpath, binding, vendor.version)
      }
      const css = vendorCss.exec(line)
      if (css) {
        vendoredPart = true
        if (cssMarker) throw new Error(`${name}: duplicate vendor CSS marker`)
        cssMarker = { indent: css[1], pkg: css[2], subpath: css[3], line }
      }
      return line
    })
    source = lines.join('\n')
    const placeholders = source.split(cssPlaceholder).length - 1
    if (placeholders > 1) throw new Error(`${name}: duplicate ${cssPlaceholder}`)
    if (placeholders === 1) {
      if (!cssMarker) throw new Error(`${name}: ${cssPlaceholder} has no vendor CSS marker`)
      const vendor = readVendor(name, cssMarker.pkg, cssMarker.subpath)
      source = source.replace(cssPlaceholder, rawTemplateBody(vendor.text.replace(/\r\n/gu, '\n')))
      source = source.replace(cssMarker.line, `${cssMarker.indent}// vendored ${cssMarker.pkg}@${vendor.version} (${cssMarker.subpath}) -- MIT, see THIRD_PARTY_NOTICES.md`)
      usedVendors.push(`${cssMarker.pkg}@${vendor.version} css`)
    } else if (cssMarker) throw new Error(`${name}: CSS marker without placeholder`)

    if (!vendoredPart) {
      source = stripWholeLineComments(source, name)
      if (!/styles/u.test(name)) source = stripCodeIndent(source, name).text
    }
    chunks.push(source)
  }

  let result = chunks.reduce((output, chunk) => {
    if (!output) return chunk
    return output.endsWith('\n') || chunk.startsWith('\n') ? output + chunk : `${output}\n${chunk}`
  }, '')
  if (!result.includes(`id: '${sourcePackageId}'`)) throw new Error('source client loader id was not found')
  result = result.replaceAll(sourcePackageId, packageId)
  return { bundle: result, parts: parts.length, vendors: usedVendors }
}

function build({ output = outputFile, log = true } = {}) {
  const result = bundle()
  writeFileSync(output, result.bundle, 'utf8')
  if (log) {
    console.log(`built ${path.relative(root, output)} from ${result.parts} source parts`)
    if (result.vendors.length) console.log(`vendored: ${result.vendors.join(', ')}`)
  }
  return { output, parts: result.parts, bytes: Buffer.byteLength(result.bundle) }
}

const executedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (executedDirectly) build()

export { build }
