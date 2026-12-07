// `node packages/terminal/scripts/build-client.mjs`: regenerate
// `packages/terminal/client.js` from `packages/terminal/client/*.js`.
//
// This is the package-local twin of the repository's root build (see
// `../../../scripts/build-client.mjs`, whose pure helpers are reused verbatim):
// the browser bundle is a classic script with no bundler and no ES modules, so
// the hand-written source lives in `client/` as ordered text slices of that one
// file and this "build" is a deterministic concat in filename order.
//
// Differences from the root build, all deliberate:
//   * source directory is this package's `client/`, output is this package's
//     `client.js`;
//   * the loader id is already the package id in 00-header.js, so there is no
//     id rewrite (a stray aggregate id would be a bug, so it is asserted
//     instead);
//   * the vendored version pin is read from the ROOT package.json: xterm is
//     pinned once for the whole repository and this package must not add its own
//     dependency (AGENTS §3/§12). `node_modules` is also resolved from the root,
//     where the single install lives.
//
// Everything else matches the root build byte for byte: the `// part:` header is
// build metadata and is dropped, whole-line comments are stripped from
// non-vendor parts, leading indentation is stripped from code lines, template
// payloads are left untouched, and `@vendor:` markers are replaced by an IIFE
// around the package's UMD build (a private module/exports pair, `self` aliased
// to globalThis, so nothing leaks onto `window`).
//
// Run it from anywhere; it resolves its own paths.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripCodeIndent, stripWholeLineComments } from '../../../scripts/build-client.mjs'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(packageDir, '../..')
const partsDir = path.join(packageDir, 'client')
const outputFile = path.join(packageDir, 'client.js')
const packageManifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const rootManifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const packageId = packageManifest.name
const HEADER = /^\/\/ part:\s*\S/u
const VENDOR_JS = /^(\s*)\/\/ @vendor: (\S+) (\S+)(?: as ([A-Za-z_$][\w$]*))?\s*$/u
const VENDOR_CSS = /^(\s*)\/\/ @vendor-css: (\S+) (\S+)\s*$/u
const CSS_PLACEHOLDER = '__XTERM_CSS_BODY__'

/** The exact version the root package.json pins for `pkg`, if any. */
function pinnedSpec(pkg) {
  if (typeof rootManifest.devDependencies?.[pkg] === 'string') return { spec: rootManifest.devDependencies[pkg], dev: true }
  if (typeof rootManifest.dependencies?.[pkg] === 'string') return { spec: rootManifest.dependencies[pkg], dev: false }
  return null
}

/** The npm command that fixes a missing or drifting vendored dependency. */
function installCommand(pkg, fallbackVersion) {
  const pin = pinnedSpec(pkg)
  const version = pin?.spec && /^\d/u.test(pin.spec) ? `@${pin.spec}` : fallbackVersion ? `@${fallbackVersion}` : ''
  const flag = pin ? (pin.dev ? '--save-dev ' : '') : '--save-dev '
  return `npm install ${flag}--save-exact ${pkg}${version}`
}

function declared(partName, pkg) {
  const pin = pinnedSpec(pkg)
  if (pin) return pin
  throw new Error(
    `packages/terminal/client/${partName}: ${pkg} is vendored into the terminal client bundle but not declared in the root package.json.\n` +
      `  declare it with: ${installCommand(pkg)}`
  )
}

/** Reads a vendored file, checking the package is installed at its pinned exact version. */
function readVendored(partName, pkg, subpath) {
  const packagePath = path.join(root, 'node_modules', pkg)
  const file = path.join(packagePath, subpath)
  if (!existsSync(file)) {
    throw new Error(
      `packages/terminal/client/${partName}: vendored file node_modules/${pkg}/${subpath} is missing.\n` +
        `  install it with: ${installCommand(pkg)}`
    )
  }
  const installed = JSON.parse(readFileSync(path.join(packagePath, 'package.json'), 'utf8'))
  const { spec } = declared(partName, pkg)
  const exact = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/u.test(spec)
  if (exact && spec !== installed.version) {
    throw new Error(
      `packages/terminal/client/${partName}: ${pkg} is installed at ${installed.version} but the root package.json pins ${spec}.\n` +
        `  reinstall the pinned version with: ${installCommand(pkg)}`
    )
  }
  return { version: installed.version, text: readFileSync(file, 'utf8') }
}

/** `@xterm/addon-fit` + `lib/addon-fit.js` -> `__vendor_addon_fit_addon_fit`. */
function derivedBinding(pkg, subpath) {
  const base = pkg.includes('/') ? pkg.slice(pkg.lastIndexOf('/') + 1) : pkg
  const name = subpath.replace(/\.[^./]+$/u, '').split('/').pop()
  return `__vendor_${`${base}_${name}`.replace(/[^A-Za-z0-9_$]+/gu, '_')}`
}

/**
 * Renders the source body of a `String.raw` template literal for `text`.
 * Only three sequences need care: a backtick or `${` would end/interpolate the
 * literal, and a trailing backslash would escape the closing backtick. Each is
 * emitted as a `\u`-escape inside a substitution, which String.raw appends as
 * the plain character.
 */
function rawTemplateBody(text) {
  let out = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '`') { out += "${'\\u0060'}"; continue }
    if (char === '\\') { out += "${'\\u005c'}"; continue }
    if (char === '$' && text[index + 1] === '{') { out += "${'\\u0024{'}"; index += 1; continue }
    out += char
  }
  return out
}

/** One IIFE around a UMD bundle, evaluated against a private module/exports pair. */
function wrapVendor(text, indent, pkg, subpath, binding, version) {
  const body = text.replace(/^\/\/# sourceMappingURL=.*$/gmu, '').replace(/\r\n/gu, '\n').trimEnd()
  return [
    `${indent}// vendored ${pkg}@${version} (${subpath}) -- MIT, see root THIRD_PARTY_NOTICES.md`,
    `${indent}const ${binding} = (() => {`,
    `${indent}  const module = { exports: {} };`,
    `${indent}  const exports = module.exports;`,
    `${indent}  const self = globalThis;`,
    body,
    `${indent}  return module.exports;`,
    `${indent}})()`
  ].join('\n')
}

function build({ output = outputFile, log = true } = {}) {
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
    if (!HEADER.test(firstLine)) throw new Error(`${name}: missing // part: header`)
    let source = newline < 0 ? '' : input.slice(newline + 1)
    let cssMarker = null
    let vendoredPart = false
    const lines = source.split('\n').map((line) => {
      const js = VENDOR_JS.exec(line)
      if (js) {
        vendoredPart = true
        const [, indent, pkg, subpath, explicitBinding] = js
        const binding = explicitBinding || derivedBinding(pkg, subpath)
        const vendor = readVendored(name, pkg, subpath)
        usedVendors.push(`${pkg}@${vendor.version}`)
        return wrapVendor(vendor.text, indent, pkg, subpath, binding, vendor.version)
      }
      const css = VENDOR_CSS.exec(line)
      if (css) {
        vendoredPart = true
        if (cssMarker) throw new Error(`${name}: duplicate vendor CSS marker`)
        cssMarker = { indent: css[1], pkg: css[2], subpath: css[3], line }
      }
      return line
    })
    source = lines.join('\n')
    const placeholders = source.split(CSS_PLACEHOLDER).length - 1
    if (placeholders > 1) throw new Error(`${name}: duplicate ${CSS_PLACEHOLDER}`)
    if (placeholders === 1) {
      if (!cssMarker) throw new Error(`${name}: ${CSS_PLACEHOLDER} has no vendor CSS marker`)
      const vendor = readVendored(name, cssMarker.pkg, cssMarker.subpath)
      source = source.replace(CSS_PLACEHOLDER, rawTemplateBody(vendor.text.replace(/\r\n/gu, '\n')))
      source = source.replace(
        cssMarker.line,
        `${cssMarker.indent}// vendored ${cssMarker.pkg}@${vendor.version} (${cssMarker.subpath}) -- MIT, see root THIRD_PARTY_NOTICES.md`
      )
      usedVendors.push(`${cssMarker.pkg}@${vendor.version} css`)
    } else if (cssMarker) throw new Error(`${name}: CSS marker without placeholder`)

    if (!vendoredPart) {
      source = stripWholeLineComments(source, name)
      if (!/styles/u.test(name)) source = stripCodeIndent(source, name).text
    }
    chunks.push(source)
  }

  let bundle = chunks.reduce((result, chunk) => {
    if (!result) return chunk
    return result.endsWith('\n') || chunk.startsWith('\n') ? result + chunk : `${result}\n${chunk}`
  }, '')
  if (!bundle.includes(`id: '${packageId}'`)) throw new Error(`terminal client loader id ${packageId} was not found`)
  writeFileSync(output, bundle, 'utf8')
  if (log) console.log(`built ${path.relative(root, output)} from ${parts.length} source parts`)
  if (log && usedVendors.length) console.log(`vendored: ${usedVendors.join(', ')}`)
  return { output, parts: parts.length, bytes: Buffer.byteLength(bundle) }
}

const executedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (executedDirectly) build()

export { build }
