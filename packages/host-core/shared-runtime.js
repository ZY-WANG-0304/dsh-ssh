// Transitional, core-private resource ownership; not wired into the live entry.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { RemoteStore } from './vendor/store.js'
import { SSHPool } from './vendor/ssh.js'
import { TargetPool } from './vendor/targets.js'
import { RemoteManager } from './vendor/remote.js'
import { JobManager } from './vendor/jobs.js'
import { createTerminalAccess } from './terminal-access.js'
import { createFilesAccess } from './files-access.js'

export function createSharedRuntime({ dshHome, log = () => {}, onRouteChanged, secretWrites = true, factories = {} } = {}) {
  if (typeof dshHome !== 'string' || !dshHome.trim() || !isAbsolute(dshHome)) {
    throw new TypeError('Expected an explicit absolute dshHome')
  }
  const make = {
    store: (options) => new RemoteStore(options),
    ssh: (options) => new SSHPool(options),
    target: (options) => new TargetPool(options),
    remote: (options) => new RemoteManager(options),
    jobs: (options) => new JobManager(options),
    ...factories
  }
  let store, ssh, target, remote, jobs, terminalAccess, filesAccess
  let closed = false, disposal
  const writes = new Set()
  let ready
  const assertOpen = () => { if (closed) throw new Error('Shared runtime is disposed') }
  const cleanupSteps = () => [
    () => jobs?.dispose(),
    () => remote?.dispose(),
    () => filesAccess?.dispose(),
    () => terminalAccess?.dispose(),
    () => {
      if (!target) return ssh?.dispose()
      const fallback = (error) => {
        const combine = (fallbackError) => { throw new AggregateError([error, fallbackError], 'Target and SSH cleanup failed') }
        try {
          const result = ssh?.dispose()
          if (result && typeof result.then === 'function') {
            return Promise.resolve(result).then(() => { throw error }, combine)
          }
        } catch (fallbackError) { return combine(fallbackError) }
        throw error
      }
      try {
        const result = target.dispose()
        return result && typeof result.then === 'function' ? Promise.resolve(result).catch(fallback) : result
      } catch (error) { return fallback(error) }
    }
  ]
  try {
    store = make.store({ dshHome, log, secretWrites })
    const knownHostsPath = join(store.root, 'known_hosts.json')
    ssh = make.ssh({ knownHostsPath, secrets: store.secretStore, log,
      onRouteChanged: (...args) => { assertOpen(); return onRouteChanged?.(...args) },
      resolveDevice: (id) => { assertOpen(); return store.host(id) },
      saveKnownHosts: (value) => {
        assertOpen()
        const write = (async () => {
          await ready
          assertOpen()
          await mkdir(dirname(knownHostsPath), { recursive: true })
          assertOpen()
          await writeFile(knownHostsPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
        })()
        writes.add(write)
        void write.then(() => writes.delete(write), () => writes.delete(write))
        return write
      }
    })
    target = make.target({ sshPool: ssh, log })
    remote = make.remote({ dshHome, pool: target, store, log })
    jobs = make.jobs({ log })
    terminalAccess = createTerminalAccess({ store, ssh, ready: () => ready, isRuntimeClosed: () => closed, log })
    filesAccess = createFilesAccess({ store, ssh, target, remote, ready: () => ready, isRuntimeClosed: () => closed, log })
  } catch (error) {
    closed = true
    const errors = [error]
    const steps = cleanupSteps()
    for (let index = 0; index < steps.length; index++) {
      let result
      try { result = steps[index]() } catch (cleanupError) { errors.push(cleanupError); continue }
      if (result && typeof result.then === 'function') {
        const pendingError = new AggregateError([...errors], 'Runtime construction failed; rollback pending')
        const rollback = (async () => {
          try { await result } catch (cleanupError) { errors.push(cleanupError) }
          for (const remaining of steps.slice(index + 1)) {
            try { await remaining() } catch (cleanupError) { errors.push(cleanupError) }
          }
          throw new AggregateError(errors, 'Runtime construction and rollback failed')
        })()
        void rollback.catch(() => {})
        Object.defineProperty(pendingError, 'rollback', { value: rollback, enumerable: true })
        throw pendingError
      }
    }
    if (errors.length > 1) throw new AggregateError(errors, 'Runtime construction and rollback failed')
    throw error
  }
  ready = Promise.resolve().then(() => { assertOpen(); return store.load() })
  // Preserve the public rejection while preventing an unobserved background load
  // failure when callers dispose before awaiting readiness.
  void ready.catch(() => {})
  const read = async (getValue) => {
    assertOpen()
    await ready
    assertOpen()
    return getValue()
  }
  return Object.freeze({
    ready,
    // `jobs` is core-owned infrastructure, not a feature capability: the
    // `/ssh-remote/jobs` route (§18 decision 1) is the only reader, and the
    // facade deliberately does not re-export the manager (§10.1 lists no jobs
    // surface). Feature packages therefore never see it.
    jobs,
    terminal: terminalAccess,
    files: filesAccess,
    state: Object.freeze({
      getSettings: () => read(() => store.settings),
      listHosts: () => read(() => store.hosts),
      getHost: (id) => read(() => store.host(id))
    }),
    dispose() {
      if (disposal) return disposal
      closed = true
      disposal = (async () => {
        await ready.catch(() => {})
        await Promise.allSettled([...writes])
        const errors = []
        for (const step of cleanupSteps()) {
          try { await step() } catch (error) { errors.push(error) }
        }
        if (errors.length) throw new AggregateError(errors, 'Shared runtime cleanup failed')
      })()
      return disposal
    }
  })
}
