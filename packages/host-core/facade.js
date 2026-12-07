// Package-private facade foundation. Live provider wiring remains separate.
const stringValue = (value) => typeof value === 'string' ? value : ''
const settingsView = (value) => Object.freeze({
  defaultHostId: stringValue(value?.defaultHostId),
  dshVersion: stringValue(value?.dshVersion),
  nodeVersion: stringValue(value?.nodeVersion),
  localEditor: stringValue(value?.localEditor)
})
const hostView = (value) => Object.freeze({
  id: stringValue(value?.id),
  name: stringValue(value?.name),
  kind: value?.kind === 'wsl' || value?.kind === 'docker' ? value.kind : 'ssh'
})
// §18.5: eleven remote methods plus `localScratchRoot` and `redactError`.
const FILES_METHODS = Object.freeze([
  'listDirectory', 'stat', 'readText', 'readBytes', 'openReadStream',
  'makeDirectory', 'writeBytes', 'openWriteStream', 'moveIntoPlace', 'chmod', 'unlink',
  'localScratchRoot', 'redactError'
])

export function createCoreFacade({ state, routes, terminal, files } = {}) {
  for (const method of ['getSettings', 'listHosts', 'getHost']) {
    if (typeof state?.[method] !== 'function') throw new TypeError(`Expected state.${method} adapter`)
  }
  if (typeof routes?.register !== 'function') throw new TypeError('Expected routes.register adapter')
  if (terminal != null) {
    for (const method of ['resolveContext', 'openPty', 'onHostRemoved']) {
      if (typeof terminal?.[method] !== 'function') throw new TypeError(`Expected terminal.${method} adapter`)
    }
  }
  // §18.1: partial files capability is not supported; one missing method is a
  // construction error rather than a service that half works.
  if (files != null) {
    for (const method of FILES_METHODS) {
      if (typeof files?.[method] !== 'function') throw new TypeError(`Expected files.${method} adapter`)
    }
  }
  let closed = false
  const assertOpen = () => {
    if (closed) throw new Error('Core facade is disposed')
  }
  // The optional terminal surface is additive; absence keeps the 4-key service.
  const terminalSurface = terminal == null ? {} : {
    terminal: Object.freeze({
      async resolveContext(request) {
        assertOpen()
        const value = await terminal.resolveContext(request)
        assertOpen()
        return value
      },
      async openPty(request) {
        assertOpen()
        const value = await terminal.openPty(request)
        assertOpen()
        return value
      }
    }),
    events: Object.freeze({
      onHostRemoved(listener) {
        assertOpen()
        return terminal.onHostRemoved(listener)
      }
    })
  }
  // The optional files surface follows the same additive pattern; `redactError`
  // stays synchronous because §18.1 types it as a plain DTO return.
  const filesSurface = files == null ? {} : {
    files: Object.freeze({
      async listDirectory(request) {
        assertOpen()
        return files.listDirectory(request)
      },
      async stat(request) {
        assertOpen()
        return files.stat(request)
      },
      async readText(request) {
        assertOpen()
        return files.readText(request)
      },
      async readBytes(request) {
        assertOpen()
        return files.readBytes(request)
      },
      async openReadStream(request) {
        assertOpen()
        return files.openReadStream(request)
      },
      async makeDirectory(request) {
        assertOpen()
        return files.makeDirectory(request)
      },
      async writeBytes(request) {
        assertOpen()
        return files.writeBytes(request)
      },
      async openWriteStream(request) {
        assertOpen()
        return files.openWriteStream(request)
      },
      async moveIntoPlace(request) {
        assertOpen()
        return files.moveIntoPlace(request)
      },
      async chmod(request) {
        assertOpen()
        return files.chmod(request)
      },
      async unlink(request) {
        assertOpen()
        return files.unlink(request)
      },
      async localScratchRoot() {
        assertOpen()
        return files.localScratchRoot()
      },
      redactError(error, options) {
        assertOpen()
        return files.redactError(error, options)
      }
    })
  }
  const service = Object.freeze({
    contract: Object.freeze({ name: '@looooong/dsh-ssh-core', version: 1 }),
    capabilities: Object.freeze({ terminal: terminal != null, files: files != null }),
    ...terminalSurface,
    ...filesSurface,
    state: Object.freeze({
      async getSettings() {
        assertOpen()
        const value = await state.getSettings()
        assertOpen()
        return settingsView(value)
      },
      async listHosts() {
        assertOpen()
        const value = await state.listHosts()
        assertOpen()
        if (!Array.isArray(value)) throw new TypeError('Expected host list array')
        return Object.freeze(value.map(hostView))
      },
      async getHost(id) {
        assertOpen()
        if (typeof id !== 'string' || !id.trim()) throw new TypeError('Expected nonempty host ID')
        const value = await state.getHost(id)
        assertOpen()
        return value == null ? null : hostView(value)
      }
    }),
    routes: Object.freeze({
      register(featureId, definitions) {
        assertOpen()
        return routes.register(featureId, definitions)
      }
    })
  })
  return { service, dispose() { closed = true } }
}
