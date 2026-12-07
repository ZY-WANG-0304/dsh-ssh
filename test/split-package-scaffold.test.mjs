import test from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => readFile(path.join(root, file), 'utf8')

const CORE_SERVICE = '@looooong/dsh-ssh-core'
const CORE_CONTRACT = { name: CORE_SERVICE, version: 1 }

// Both split features are wired: terminal since Phase L2, files since Phase
// ③-C. A compatible core now makes each entry build its real managers and
// register its own routes instead of reporting a dormant scaffold, so what is
// left per feature is only data — route count, frozen owner id, path prefix and
// which core subscriptions the managers take.
const FEATURES = {
  terminal: {
    // `/ssh-remote/terminal/{list,open,read,input,resize,snapshot,close}`.
    routes: 7,
    owner: '@looooong/dsh-ssh-terminal',
    prefix: '/ssh-remote/terminal/',
    // `TerminalManager` subscribes to `core.events.onHostRemoved` in its
    // constructor, so the disposer releases the routes and then that event.
    released: ['routes', 'events'],
    core: terminalCore
  },
  files: {
    // 21 routes over the four live prefixes `/remote`, `/local`, `/files` and
    // `/transfer` (`/editor` stays reserved with no endpoint); only the shared
    // `/ssh-remote/` root is common to all of them.
    routes: 21,
    owner: '@looooong/dsh-ssh-files',
    prefix: '/ssh-remote/',
    // The files entry takes no core event subscription — `EditorManager` and
    // `TransferManager` are self-contained — so its disposer releases routes only.
    released: ['routes'],
    core: filesCore
  }
}

for (const feature of Object.keys(FEATURES)) {
  const spec = FEATURES[feature]
  // Phase ③-C: files joined terminal on the wired path, so this test no longer
  // branches on "dormant vs wired" and both features exercise the same checks.
  test(`${feature} scaffold uses canonical core identity and wires routes`, async () => {
    const module = await import(`../packages/${feature}/index.js`)
    const source = await read(`packages/${feature}/index.js`)
    assert.equal(module.CORE_SERVICE, CORE_SERVICE)
    assert.match(source, /contract\?\.name|contract\.name/)
    assert.match(source, /contract\?\.version|contract\.version/)
    assert.match(source, new RegExp(`capabilities\\?\\.${feature}`))

    let lookups = 0
    const events = []
    const ctx = {
      get(name) {
        lookups += 1
        assert.equal(name, CORE_SERVICE)
        return null
      },
      logger: { warn: (message, payload) => events.push({ message, payload }) }
    }
    const disposeMissing = module.apply(ctx)
    assert.equal(lookups, 1)
    assert.equal(typeof disposeMissing, 'function')
    assert.doesNotThrow(() => disposeMissing())
    assert.equal(events.at(-1).payload.reason, 'core-service-unavailable')

    for (const invalidCore of [
      { contract: { ...CORE_CONTRACT, version: 2 }, capabilities: { [feature]: true } },
      { contract: CORE_CONTRACT, capabilities: { [feature]: false } },
      { contract: CORE_CONTRACT, capabilities: {} }
    ]) {
      const invalidCtx = { get: () => invalidCore, logger: ctx.logger }
      const disposeInvalid = module.apply(invalidCtx)
      assert.equal(typeof disposeInvalid, 'function')
      assert.doesNotThrow(() => disposeInvalid())
      assert.equal(events.at(-1).payload.state, 'dormant')
    }

    // Compatible core advertising this capability: the entry must build its real
    // managers, register its exact routes through the frozen owner id, and
    // return a disposer that releases the routes before the managers
    // (idempotently).
    const { service: compatibleCore, registered, released } = spec.core()
    const eventsBefore = events.length
    const disposeCompatible = module.apply({ get: () => compatibleCore, logger: ctx.logger })
    assert.equal(typeof disposeCompatible, 'function')
    assert.equal(events.length, eventsBefore, 'a wired core reports no dormant diagnostic')
    assert.equal(registered.length, 1)
    assert.equal(registered[0].owner, spec.owner)
    assert.equal(registered[0].definitions.length, spec.routes)
    for (const definition of registered[0].definitions) {
      assert.equal(definition.kind, 'exact')
      assert.equal(typeof definition.handler, 'function')
      assert.ok(definition.path.startsWith(spec.prefix), `${feature} registered an unexpected path: ${definition.path}`)
    }
    assert.doesNotThrow(() => disposeCompatible())
    assert.deepEqual(released, spec.released, 'routes are released before the manager is disposed')
    assert.doesNotThrow(() => disposeCompatible(), 'the disposer is idempotent')
    assert.deepEqual(released, spec.released, 'a second dispose must not release anything twice')
  })
}

/** Recording `core.routes.register` shared by both fake cores. */
function routeRegistry(registered, released) {
  return {
    register(owner, definitions) {
      registered.push({ owner, definitions })
      let active = true
      return () => {
        if (!active) return
        active = false
        released.push('routes')
      }
    }
  }
}

/**
 * A compatible core for the terminal entry: `TerminalManager` needs
 * `core.terminal.resolveContext`/`openPty` at construction and
 * `core.events.onHostRemoved` for its device-removal subscription.
 */
function terminalCore() {
  const registered = []
  const released = []
  const service = {
    contract: CORE_CONTRACT,
    capabilities: { terminal: true },
    terminal: {
      async resolveContext() {
        return null
      },
      async openPty() {
        throw new Error('unused in the scaffold test')
      }
    },
    events: {
      onHostRemoved() {
        let active = true
        return () => {
          if (!active) return
          active = false
          released.push('events')
        }
      }
    },
    routes: routeRegistry(registered, released)
  }
  return { service, registered, released }
}

/**
 * A compatible core for the files entry. Unlike terminal, this entry builds the
 * real `EditorManager`, `TransferManager` and route table synchronously, and all
 * three validate the core surface in their constructors (`docs/core-service-contract.md`
 * §18.1): a stub that only carries `contract`/`capabilities` now throws and the
 * entry reports `files-wiring-failed` instead of activating. The methods below
 * are the union of what those constructors require, and none of them is called:
 * the test only asserts the wiring, never a request.
 */
function filesCore() {
  const registered = []
  const released = []
  // `EditorManager`'s constructor fires one unawaited `cleanup()` sweep over
  // this root; a path that does not exist makes that sweep a no-op (`{removed:0}`)
  // without creating anything on disk.
  const scratchRoot = path.join(tmpdir(), 'dsh-ssh-files-scaffold-scratch')
  const service = {
    contract: CORE_CONTRACT,
    capabilities: { files: true },
    state: {
      async getHost() {
        return null
      },
      async getSettings() {
        return {}
      }
    },
    files: {
      // Read-only surface required by `createFilesRoutes` (§18.2).
      async listDirectory(request) {
        return { path: request?.path ?? '', home: '', parent: null, entries: [] }
      },
      async stat(request) {
        return { path: request?.path ?? '', dir: false, size: 0, mtimeMs: null, mode: 0 }
      },
      async readText(request) {
        return { path: request?.path ?? '', text: '', bytes: 0, truncated: false, binary: false, size: 0, mtimeMs: null }
      },
      async readBytes(request) {
        return { path: request?.path ?? '', buffer: Buffer.alloc(0), size: 0, mtimeMs: null, mode: 0 }
      },
      async openReadStream() {
        throw new Error('unused in the scaffold test')
      },
      async makeDirectory(request) {
        return { path: String(request?.path ?? '') }
      },
      // Mutating surface required by `EditorManager` and `TransferManager` (§18.3).
      async writeBytes() {},
      async openWriteStream() {
        throw new Error('unused in the scaffold test')
      },
      async moveIntoPlace() {},
      async chmod() {},
      async unlink() {},
      // §18.4: the scratch root is the edit directory itself, never its parent.
      async localScratchRoot() {
        return scratchRoot
      },
      redactError(error) {
        return {
          code: String(error?.code ?? ''),
          message: String(error?.message ?? ''),
          hint: String(error?.hint ?? ''),
          hintEn: String(error?.hintEn ?? ''),
          retryable: error?.retryable === true
        }
      }
    },
    routes: routeRegistry(registered, released)
  }
  return { service, registered, released }
}

// Phase M3: every split package ships its own Plugin Manager display resources.
// DSH resolves `<specifier>/locale/en.json` first and then enumerates EVERY
// `.json` in that directory (filename = language id, lowercase duplicates are an
// error), so the assertions below are the runtime's own rules, not conventions:
// `meta.title`/`meta.description` must be non-empty strings, `meta.detail` must
// name an existing markdown file inside the package, and the icon must be a
// self-contained SVG inside the package. The detail document is exactly one
// image line; the preview must decode and carry the documented canvas size.
const LOCALE_ID = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/u
const ICON_LIMIT_BYTES = 256 * 1024
const DETAIL_LIMIT_BYTES = 1024 * 1024

/** Read a package file as bytes, or null when it does not exist. */
async function readBytes(file) {
  try {
    return await readFile(path.join(root, file))
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

/** A package-relative path: `/`-separated, inside the package, no escape. */
function assertPackagePath(value, label) {
  assert.equal(typeof value, 'string', `${label} must be a string`)
  assert.ok(value.length > 0, `${label} must not be empty`)
  assert.doesNotMatch(value, /\\/u, `${label} must use / separators: ${value}`)
  assert.doesNotMatch(value, /^\/|^[A-Za-z]:/u, `${label} must be relative: ${value}`)
  const normalized = path.posix.normalize(value)
  assert.ok(!normalized.startsWith('../') && normalized !== '..', `${label} must stay inside the package: ${value}`)
  return normalized
}

/** The self-containment rules for Plugin Manager artwork. */
function assertSelfContainedSvg(source, file) {
  for (const [pattern, why] of [
    [/<style[\s>]/iu, '<style>'],
    [/<script[\s>]/iu, '<script>'],
    [/<image[\s>]/iu, '<image>'],
    [/<foreignObject[\s>]/iu, '<foreignObject>'],
    [/<text[\s>]/iu, '<text>'],
    [/\son[A-Za-z]+\s*=/u, 'an inline event handler'],
    [/<animate|<set[\s>]/iu, 'animation']
  ]) {
    assert.doesNotMatch(source, pattern, `${file} must not contain ${why}`)
  }
  assert.match(source, /^<svg[\s>]/u, `${file} must be an SVG root`)
  assert.match(source, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/u, `${file} must declare the SVG namespace`)
  assert.doesNotMatch(source, /(?:href|src)\s*=\s*"(?!#)/u, `${file} must not reference external or raster resources`)
  // Gradient/mask ids are referenced by url(#id); they must be defined locally.
  for (const [, id] of source.matchAll(/url\(#([^)\s]+)\)/gu)) {
    assert.ok(source.includes(`id="${id}"`), `${file} references an undefined local id: ${id}`)
  }
  assert.equal(source.trim().endsWith('</svg>'), true, `${file} must close its SVG root`)
}

// Packages that are migrated far enough to ship their own Plugin Manager row and
// must therefore ship its display resources. Data-driven so `files`, `host-core`
// and `client` can be added later without rewriting the assertions below.
// Phase ③-C adds `files`: it now registers its own row and mounts real routes.
const MIGRATED = ['terminal', 'files']

for (const feature of MIGRATED) {
  test(`${feature} package ships Plugin Manager display resources`, async () => {
    const manifest = JSON.parse(await read(`packages/${feature}/package.json`))

    // ── locale directory ──────────────────────────────────────────────────
    const localeDir = path.join(root, 'packages', feature, 'locale')
    const entries = await readdir(localeDir).catch(() => null)
    assert.ok(entries, `${feature} must ship a locale/ directory`)
    const jsonFiles = entries.filter((name) => name.endsWith('.json')).sort()
    assert.ok(jsonFiles.length > 0, `${feature} locale/ must contain at least one .json`)
    const seenIds = new Set()
    for (const name of jsonFiles) {
      const id = name.slice(0, -'.json'.length)
      assert.match(id, LOCALE_ID, `${feature}/locale/${name} is not a valid language id`)
      const lower = id.toLowerCase()
      assert.ok(!seenIds.has(lower), `${feature} has duplicate language ids differing only by case: ${id}`)
      seenIds.add(lower)
    }
    // The runtime resolves `locale/en.json` first; without it there is no metadata.
    assert.ok(jsonFiles.includes('en.json'), `${feature}/locale/en.json is required`)

    for (const name of jsonFiles) {
      const file = `packages/${feature}/locale/${name}`
      const meta = JSON.parse(await read(file))?.meta
      assert.ok(meta && typeof meta === 'object', `${file} must contain a meta object`)
      for (const field of ['title', 'description']) {
        assert.equal(typeof meta[field], 'string', `${file} meta.${field} must be a string`)
        assert.ok(meta[field].trim().length > 0, `${file} meta.${field} must not be blank`)
      }
      // A title is the capability, not the aggregate plugin name.
      assert.ok(meta.title.length <= 60, `${file} meta.title is too long for a plugin row: ${meta.title}`)
      assert.notEqual(meta.title, manifest.name, `${file} meta.title must be a human title, not the package name`)
      if ('detail' in meta) {
        const detail = assertPackagePath(meta.detail, `${file} meta.detail`)
        assert.match(detail, /\.(?:md|markdown)$/u, `${file} meta.detail must end in .md/.markdown: ${detail}`)
        const bytes = await readBytes(`packages/${feature}/${detail}`)
        assert.ok(bytes, `${file} declares meta.detail but packages/${feature}/${detail} does not exist`)
        assert.ok(bytes.length <= DETAIL_LIMIT_BYTES, `${file} meta.detail exceeds ${DETAIL_LIMIT_BYTES} bytes`)
        const document = bytes.toString('utf8')
        const images = [...document.matchAll(/!\[([^\]]*)\]\(([^)\s]+)\)/gu)]
        assert.equal(images.length, 1, `${feature}/${detail} must contain exactly one image line`)
        const [whole, alt, target] = images[0]
        assert.equal(document.trim(), whole, `${feature}/${detail} must contain only the image line`)
        assert.ok(alt.trim().length > 0, `${feature}/${detail} image alt text must not be empty`)
        assert.doesNotMatch(alt, /^[a-z0-9_.-]+$/u, `${feature}/${detail} image alt text must describe the image`)
        assert.doesNotMatch(target, /^(?:https?:|data:)/u, `${feature}/${detail} image must be a local file: ${target}`)
        const imagePath = assertPackagePath(path.posix.join(path.posix.dirname(detail), target), `${feature}/${detail} image`)
        const imageBytes = await readBytes(`packages/${feature}/${imagePath}`)
        assert.ok(imageBytes, `${feature}/${detail} references a missing image: ${imagePath}`)
        assert.equal(imageBytes.subarray(0, 4).toString('utf8'), '<svg', `${imagePath} must be an SVG`)
        assertSelfContainedSvg(imageBytes.toString('utf8'), imagePath)
        assert.match(
          imageBytes.toString('utf8'),
          /width="640" height="300" viewBox="0 0 640 300"/u,
          `${imagePath} must use the documented 640x300 preview canvas`
        )
      }
    }

    // ── icon ──────────────────────────────────────────────────────────────
    // `package.json` `icon` wins over `./icon`; either way it stays in-package.
    const iconTarget = typeof manifest.icon === 'string' ? manifest.icon : null
    const iconExport = manifest.exports?.['./icon']
    const iconFile = iconTarget ?? (typeof iconExport === 'string' ? iconExport : null)
    assert.ok(iconFile, `${feature} must expose an icon (package.json "icon" or exports["./icon"])`)
    const iconPath = assertPackagePath(iconFile, `${feature} icon`)
    assert.match(iconPath, /\.(?:svg|png|jpg|jpeg|webp)$/u, `${feature} icon has an unsupported format: ${iconPath}`)
    const iconBytes = await readBytes(`packages/${feature}/${iconPath}`)
    assert.ok(iconBytes, `${feature} icon is declared but missing: ${iconPath}`)
    assert.ok(iconBytes.length <= ICON_LIMIT_BYTES, `${feature} icon exceeds ${ICON_LIMIT_BYTES} bytes`)
    assert.equal(iconBytes.subarray(0, 4).toString('utf8'), '<svg', `${iconPath} must be an SVG`)
    const iconSource = iconBytes.toString('utf8')
    assertSelfContainedSvg(iconSource, iconPath)
    // Plugin Manager draws the tile itself, so the artwork is transparent and
    // keeps the 36x36 optical box.
    assert.match(iconSource, /width="36" height="36" viewBox="0 0 36 36"/u, `${iconPath} must use the documented 36x36 box`)
    assert.doesNotMatch(iconSource, /<rect[^>]*\bfill="url\(/u, `${iconPath} must not paint a background tile`)

    // ── packaging ─────────────────────────────────────────────────────────
    // Local directory installation links the checkout, but a packed copy is
    // filtered by `files`, so every display resource must be listed there.
    const files = manifest.files
    assert.ok(Array.isArray(files), `${feature} package.json must declare a files array`)
    for (const entry of ['locale/*.json', 'docs', 'icon.svg']) {
      assert.ok(files.includes(entry), `${feature} files[] must include ${entry}`)
    }
    assert.ok(files.includes('README.md'), `${feature} files[] must include the README fallback`)
    assert.ok(manifest.exports?.['./locale/*.json'], `${feature} must export ./locale/*.json`)
    assert.ok(manifest.exports?.['./icon'], `${feature} must export ./icon`)
  })
}

test('host-core entry composes minimal provider instead of the full legacy Host', async () => {
  const source = await read('packages/host-core/index.js')
  assert.doesNotMatch(source, /legacyApply|\.\.\/\.\.\/lib\/index\.js/)
  for (const file of ['shared-runtime.js', 'route-carriers.js', 'provider.js']) assert.ok(source.includes(`from './${file}'`))
  assert.match(source, /provideCore\(ctx,/)
  const module = await import('../packages/host-core/index.js')
  assert.equal(module.name, CORE_SERVICE)
  assert.deepEqual(module.inject, [process.versions.electron ? 'connection' : 'webServer'])
})
