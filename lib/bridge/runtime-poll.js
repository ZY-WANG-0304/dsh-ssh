// Visibility-gated background poll used by the host half. The browser reports
// whether its panel is mounted and whether the document/window is visible; the
// host only keeps a timer while at least one *live* report says a surface is
// mounted (and visible, unless the user asked for hidden polling). Each report
// carries a per-window `clientId`, so two windows no longer overwrite each
// other: a second window hiding its panel cannot stop polling for the first.
// A window that is closed or crashes sends nothing, so every report expires
// after VISIBILITY_CLIENT_TTL_MS and polling stops by itself once all windows
// are gone. Expiry is checked on every poll cycle and by one independent
// unref'd timer, so it also happens while polling is stopped (a hidden window
// that never comes back must not pin the entries forever). Hidden time is
// silent, and becoming visible again performs one immediate refresh instead of
// a catch-up burst.
//
// An older client that does not send `clientId` falls back to one fixed slot
// (`legacy`), which keeps its last reported state without touching other slots.

/** How long one window's mounted/visible report stays authoritative. */
export const VISIBILITY_CLIENT_TTL_MS = 60000

/** Slot used by clients that do not send `clientId` (0.5/0.6-era bundles). */
const LEGACY_CLIENT_ID = 'legacy'

export function createVisibilityPoll({
  poll,
  delay = () => 5000,
  hiddenPolling = () => false,
  log = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = () => Date.now(),
  staleMs = VISIBILITY_CLIENT_TTL_MS
}) {
  let disposed = false
  let timer = null
  let running = false
  // Independent expiry timer: it deletes a stale report even while the poll
  // timer is stopped (hidden panel), so a closed window cannot pin it forever.
  let pruneTimer = null
  // Once any window has reported, "no live reports" means every window is gone
  // and polling must stop. Before the first report the pre-0.6 default (poll)
  // still applies, because the process may start before the browser connects.
  let reported = false
  const clients = new Map()

  const ttl = Number.isFinite(Number(staleMs)) && Number(staleMs) > 0
    ? Number(staleMs)
    : VISIBILITY_CLIENT_TTL_MS
  const atNow = () => Number(now()) || 0

  /** Drop reports that stopped updating (closed/crashed window). */
  const prune = () => {
    const at = atNow()
    for (const [key, entry] of clients) {
      if (!entry || at - entry.at > ttl) clients.delete(key)
    }
  }
  const live = () => {
    prune()
    return [...clients.values()]
  }
  const allowed = () => {
    if (disposed) return false
    const entries = live()
    if (entries.length === 0) return !reported
    const hiddenOk = Boolean(hiddenPolling())
    return entries.some((entry) => entry.mounted && (entry.visible || hiddenOk))
  }
  const clear = () => {
    if (timer !== null) {
      clearTimer(timer)
      timer = null
    }
  }
  const clearPrune = () => {
    if (pruneTimer !== null) {
      clearTimer(pruneTimer)
      pruneTimer = null
    }
  }
  /** Wait until the soonest report expires (1..ttl), or one ttl from now. */
  const nextPruneDelay = () => {
    let soonest = Infinity
    for (const entry of clients.values()) {
      if (entry && entry.at < soonest) soonest = entry.at
    }
    if (!Number.isFinite(soonest)) return ttl
    return Math.max(1000, Math.min(ttl, soonest + ttl + 1 - atNow()))
  }
  const schedulePrune = () => {
    if (disposed || pruneTimer !== null || clients.size === 0) return
    pruneTimer = setTimer(() => {
      pruneTimer = null
      prune()
      if (disposed) return
      // Real expiry can flip allowed() to false between two poll cycles; stop
      // the poll timer now instead of waiting for the next tick to notice.
      if (!allowed()) clear()
      if (clients.size > 0) schedulePrune()
    }, nextPruneDelay())
    if (typeof pruneTimer?.unref === 'function') pruneTimer.unref()
  }
  const arm = () => {
    if (timer !== null || disposed || !allowed()) return
    const raw = Number(delay())
    const wait = Number.isFinite(raw) && raw > 0 ? raw : 5000
    timer = setTimer(() => {
      timer = null
      void cycle()
    }, wait)
    if (typeof timer?.unref === 'function') timer.unref()
  }
  const cycle = async () => {
    if (disposed || running || !allowed()) return
    running = true
    try {
      await poll()
    } catch (error) {
      // `poll` already logs its own failures; a sandbox/test stub may throw.
      log('warn', `background poll failed: ${error?.message || error}`)
    } finally {
      running = false
      arm()
    }
  }
  const refresh = async () => {
    if (disposed || !allowed()) return
    clear()
    await cycle()
  }

  return {
    async start() {
      await refresh()
    },
    /**
     * Apply one window's report and return the aggregate state. `clientId` is
     * optional: without it the report owns the fixed `legacy` slot.
     */
    setVisibility(next = {}) {
      if (disposed) return { running: false, mounted: false, visible: false, clients: 0 }
      const was = allowed()
      const key = String(next?.clientId || '').trim() || LEGACY_CLIENT_ID
      const previous = clients.get(key)
      // A partial report keeps what this window said last time; a new slot
      // starts from the same default the old single global switch had.
      const mounted = typeof next.mounted === 'boolean' ? next.mounted : (previous?.mounted ?? true)
      const visible = typeof next.visible === 'boolean' ? next.visible : (previous?.visible ?? true)
      clients.set(key, { mounted, visible, at: atNow() })
      reported = true
      // Keep the independent expiry timer alive for this window's report, even
      // while polling itself is stopped (hidden panel).
      schedulePrune()
      if (!allowed()) {
        clear()
        return { running: false, mounted, visible, clients: clients.size }
      }
      if (!was) {
        // Restored: one immediate refresh, then the ordinary cadence.
        void refresh()
      } else {
        arm()
      }
      return { running: true, mounted, visible, clients: clients.size }
    },
    refresh,
    dispose() {
      disposed = true
      clear()
      clearPrune()
      clients.clear()
    },
    state() {
      const entries = live()
      return {
        running: allowed(),
        mounted: entries.length ? entries.some((entry) => entry.mounted) : !reported,
        visible: entries.length ? entries.some((entry) => entry.visible) : !reported,
        pending: timer !== null,
        disposed,
        clients: entries.length
      }
    }
  }
}
