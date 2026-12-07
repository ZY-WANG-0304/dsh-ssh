// Core-private, SSH-only PTY leases. Never expose the raw host, pool or channel.
const TERMINAL_TERM = 'xterm-256color'
const EVENTS = new Set(['data', 'exit', 'error', 'close'])

function codedError(code, message) {
  return Object.assign(new Error(message), { code })
}

function basename(value) {
  const text = String(value ?? '')
  if (!text || text === '/' || text === '\\') return text ? '/' : '~'
  const parts = text.split(/[\\/]+/u).filter(Boolean)
  return parts.at(-1) || '/'
}

function safeClose(channel) {
  try { channel?.close?.() } catch { /* teardown is best effort */ }
}

export function createTerminalAccess({ store, ssh, ready, isRuntimeClosed = () => false, log = () => {} } = {}) {
  if (typeof store?.host !== 'function' || !Array.isArray(store.workspaces) || typeof store.removeHost !== 'function') {
    throw new TypeError('Expected Store host/workspaces/removeHost access')
  }
  if (typeof ssh?.client !== 'function' || typeof ssh?.shellPty !== 'function') {
    throw new TypeError('Expected private SSH client and shellPty operations')
  }
  if (!(typeof ready === 'function' || ready && typeof ready.then === 'function')) throw new TypeError('Expected shared runtime readiness')
  const waitReady = () => typeof ready === 'function' ? ready() : ready
  const active = new Map()
  const pendingByHost = new Map()
  const pendingAll = new Set()
  const deleting = new Set()
  const listeners = new Set()
  const deletionCounts = new Map()
  const deletionQueues = new Map()
  const pendingDeletes = new Set()
  let disposed = false
  let disposal
  const assertOpen = () => {
    if (disposed || isRuntimeClosed()) throw codedError('terminal-closed', '终端服务已经停止')
  }
  const hostFor = (hostId) => {
    const host = store.host(hostId)
    return host?.kind === 'ssh' ? host : null
  }
  const resolveValues = (hostId, cwd) => {
    const host = hostFor(hostId)
    if (!host || deleting.has(hostId)) return null
    const resolvedCwd = cwd ? cwd : String(host.defaultPath || '~')
    const device = String(host.name || host.host || host.id || '设备')
    const project = store.workspaces.find((row) => row && row.hostId === hostId && row.remotePath === resolvedCwd)
    const title = project?.name ? `${project.name} · ${device}` : `${device} · ${basename(resolvedCwd)}`
    return Object.freeze({ hostId, cwd: resolvedCwd, title })
  }
  const checkHostId = (value) => {
    if (typeof value !== 'string' || !value.trim()) throw new TypeError('Expected nonempty hostId')
    return value
  }
  const trackOpen = (hostId, operation) => {
    let hostPending = pendingByHost.get(hostId)
    if (!hostPending) pendingByHost.set(hostId, hostPending = new Set())
    hostPending.add(operation)
    pendingAll.add(operation)
    const settled = () => {
      hostPending.delete(operation)
      pendingAll.delete(operation)
      if (hostPending.size === 0) pendingByHost.delete(hostId)
    }
    void operation.then(settled, settled)
    return operation
  }
  const waitHostOpens = async (hostId) => {
    while (pendingByHost.has(hostId)) await Promise.allSettled([...pendingByHost.get(hostId)])
  }
  const closeHostHandles = (hostId) => {
    const errors = []
    for (const lease of [...(active.get(hostId) || [])]) {
      try { lease.close() } catch (error) { errors.push(error) }
    }
    if (errors.length) throw new AggregateError(errors, 'Terminal PTY close failed')
  }
  const publishRemoved = (hostId) => {
    for (const listener of [...listeners]) {
      try { listener(hostId) } catch (error) {
        try { log('warn', `terminal host-removed listener failed: ${error?.message || error}`) } catch { /* ignore logger failures */ }
      }
    }
  }
  const originalRemoveHostMethod = store.removeHost
  const originalRemoveHost = originalRemoveHostMethod.bind(store)
  const removeHost = (id, options) => {
    const hostId = String(id ?? '')
    if (!hostId) return originalRemoveHost(id, options)
    deletionCounts.set(hostId, (deletionCounts.get(hostId) || 0) + 1)
    deleting.add(hostId)
    const previous = deletionQueues.get(hostId) || Promise.resolve()
    const operation = previous.catch(() => {}).then(async () => {
      try {
        const before = store.host(hostId)
        if (!before) return []
        let result
        let failure
        try {
          result = await originalRemoveHost(id, options)
        } catch (error) {
          failure = error
        }
        const after = store.host(hostId)
        const recordChanged = after !== before
        if (recordChanged) {
          try { closeHostHandles(hostId) } catch (error) {
            try { log('warn', `terminal PTY close after host deletion failed: ${error?.message || error}`) } catch { /* ignore logger failures */ }
          }
          await waitHostOpens(hostId)
          publishRemoved(hostId)
        }
        if (failure) throw failure
        return result
      } finally {
        const count = (deletionCounts.get(hostId) || 1) - 1
        if (count > 0) deletionCounts.set(hostId, count)
        else {
          deletionCounts.delete(hostId)
          deleting.delete(hostId)
        }
      }
    })
    deletionQueues.set(hostId, operation)
    pendingDeletes.add(operation)
    void operation.then(() => {
      pendingDeletes.delete(operation)
      if (deletionQueues.get(hostId) === operation) deletionQueues.delete(hostId)
    }, () => {
      pendingDeletes.delete(operation)
      if (deletionQueues.get(hostId) === operation) deletionQueues.delete(hostId)
    })
    return operation
  }
  store.removeHost = removeHost

  const resolveContext = async ({ hostId, cwd = '' } = {}) => {
    checkHostId(hostId)
    if (typeof cwd !== 'string') throw new TypeError('Expected string cwd')
    assertOpen()
    await waitReady()
    assertOpen()
    return resolveValues(hostId, cwd)
  }

  const openPty = ({ hostId, cwd = '', cols, rows, term } = {}) => {
    checkHostId(hostId)
    if (typeof cwd !== 'string') throw new TypeError('Expected string cwd')
    if (!Number.isInteger(cols) || cols < 1 || cols > 500) throw new TypeError('Expected cols from 1 to 500')
    if (!Number.isInteger(rows) || rows < 1 || rows > 300) throw new TypeError('Expected rows from 1 to 300')
    if (term !== TERMINAL_TERM) throw new TypeError(`Expected term ${TERMINAL_TERM}`)
    assertOpen()
    if (deleting.has(hostId)) throw codedError('terminal-offline', '设备不存在或正在删除')
    const operation = (async () => {
      await waitReady()
      assertOpen()
      if (deleting.has(hostId)) throw codedError('terminal-offline', '设备不存在或正在删除')
      const context = resolveValues(hostId, cwd)
      if (!context) throw codedError('terminal-offline', '设备不存在或不是 SSH 设备')
      const host = hostFor(hostId)
      if (!host) throw codedError('terminal-offline', '设备不存在或不是 SSH 设备')
      try {
        const client = await ssh.client(host)
        if (client && typeof client.setNoDelay === 'function') client.setNoDelay(true)
      } catch { /* no-delay is a latency optimization */ }
      assertOpen()
      if (deleting.has(hostId) || store.host(hostId) !== host) {
        throw codedError('terminal-offline', '设备不存在或正在删除')
      }
      let raw
      try {
        raw = await ssh.shellPty(host, { cwd: context.cwd, cols, rows, term: TERMINAL_TERM })
      } catch (error) {
        throw error?.code === 'terminal-offline' ? error : Object.assign(new Error(`终端连接失败：${error?.message || error}`), { code: 'terminal-offline', cause: error })
      }
      if (!raw?.stream || typeof raw.stream.on !== 'function' || typeof raw.stream.write !== 'function' ||
        typeof raw.setWindow !== 'function' || typeof raw.close !== 'function') {
        safeClose(raw)
        throw codedError('terminal-offline', 'SSH transport returned an invalid PTY handle')
      }
      if (disposed || isRuntimeClosed() || deleting.has(hostId) || store.host(hostId) !== host) {
        safeClose(raw)
        if (disposed || isRuntimeClosed()) throw codedError('terminal-closed', '终端服务已经停止')
        throw codedError('terminal-offline', '设备不存在或正在删除')
      }
      let closed = false
      const group = active.get(hostId) || new Set()
      active.set(hostId, group)
      const removeCloseListener = () => {
        try {
          if (typeof raw.stream.off === 'function') raw.stream.off('close', onRemoteClose)
          else raw.stream.removeListener?.('close', onRemoteClose)
        } catch { /* ignore */ }
      }
      const release = () => {
        if (closed) return
        closed = true
        removeCloseListener()
        group.delete(channel)
        if (group.size === 0) active.delete(hostId)
      }
      const onRemoteClose = () => release()
      const stream = Object.freeze({
        on(event, listener) {
          if (!EVENTS.has(event) || typeof listener !== 'function') throw new TypeError('Unsupported terminal stream listener')
          raw.stream.on(event, listener)
          return stream
        },
        off(event, listener) {
          if (!EVENTS.has(event)) throw new TypeError('Unsupported terminal stream event')
          if (typeof raw.stream.off === 'function') raw.stream.off(event, listener)
          else raw.stream.removeListener?.(event, listener)
          return stream
        },
        removeListener(event, listener) {
          if (!EVENTS.has(event)) throw new TypeError('Unsupported terminal stream event')
          raw.stream.removeListener?.(event, listener)
          return stream
        },
        listenerCount(event) {
          if (event !== 'error') throw new TypeError('Only error listener count is available')
          return raw.stream.listenerCount?.('error') || 0
        },
        write(data) {
          if (closed) throw codedError('terminal-closed', '终端连接已经关闭')
          if (!(typeof data === 'string' || data instanceof Uint8Array)) throw new TypeError('Expected terminal bytes')
          return raw.stream.write(data)
        }
      })
      const channel = Object.freeze({
        stream,
        setWindow(width, height) { if (!closed) raw.setWindow(width, height) },
        close() {
          if (closed) return
          release()
          raw.close()
        }
      })
      group.add(channel)
      raw.stream.on('close', onRemoteClose)
      return Object.freeze({ context, channel })
    })()
    return trackOpen(hostId, operation)
  }

  const onHostRemoved = (listener) => {
    if (typeof listener !== 'function') throw new TypeError('Expected host-removed listener')
    assertOpen()
    listeners.add(listener)
    let activeSubscription = true
    return () => {
      if (!activeSubscription) return
      activeSubscription = false
      listeners.delete(listener)
    }
  }

  const dispose = () => {
    if (disposal) return disposal
    disposed = true
    store.removeHost = originalRemoveHostMethod
    const errors = []
    try {
      for (const hostId of [...active.keys()]) closeHostHandles(hostId)
    } catch (error) { errors.push(error) }
    listeners.clear()
    disposal = (async () => {
      await Promise.allSettled([...pendingDeletes])
      await Promise.allSettled([...pendingAll])
      for (const hostId of [...active.keys()]) {
        try { closeHostHandles(hostId) } catch (error) { errors.push(error) }
      }
      if (errors.length) throw new AggregateError(errors, 'Terminal PTY disposal failed')
    })()
    return disposal
  }

  return Object.freeze({ resolveContext, openPty, onHostRemoved, dispose })
}
