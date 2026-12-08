// part: 05-vendor-xterm -- on-demand terminal engine chunk loader (xterm.js + fit addon)
    // ── terminal engine (C7/F-02: on-demand chunk) ──────────────────────────
    // The xterm UMD bodies are ~290 KB and every DSH window used to download and
    // parse them because they were inlined in this bundle (first as eager code,
    // then as a lazy factory that still carried all the bytes). They now ship as a
    // separate package-local chunk, `lib/client.xterm.js`, which the DSH client
    // module system serves next to this bundle and only fetches when a terminal is
    // opened:
    //
    //   * current DSH: `require.async('./client.xterm.js')` injects the chunk
    //     script, materializes its factory and resolves with its exports;
    //   * a shell that serves package-local chunks but has no `require.async`
    //     (older 0.2.x shell): the boot graph in `window.__DSH_BOOT__` carries the
    //     bundle revision, so the same chunk is appended as a plain script and its
    //     global export is read (`terminalVendorScript` / `terminalVendorChunkUrl`);
    //   * the aggregate `packages/client` twin still inlines both UMD bodies at
    //     build time (a plain module object) — accept that shape too, so the twin
    //     and a hot-swapped older bundle keep working with no chunk at all;
    //   * a plugin hot reload re-fetches and re-executes the chunk in the same
    //     page: the generated chunk body is one IIFE, so a second execution is
    //     safe, and if it ever fails the vendor parked by the previous execution
    //     is used as a fallback (the terminal keeps working until a page refresh);
    //   * a view whose load failed or stalled does not have to be the one that
    //     recovers: it subscribes to `onTerminalVendorReady` while it waits (and
    //     after a failure), so another tab's retry, or the stalled request finally
    //     landing, remounts it without a per-tab Retry click. The view's bounded
    //     wait that turns a hung request into a retryable failure lives in
    //     63-terminal-view.js (`terminalEngineWatch`); this loader owns the single
    //     page-level request. For the plain-script fallback it also owns a
    //     request-level deadline (w7b-chunk F-05): a tag that fires neither load
    //     nor error settles with a readable error and is detached, so Retry can
    //     never stack same-URL elements in <head>;
    //   * anything else (no chunk route, chunk 404, blocked script) rejects with a
    //     readable error; the terminal view shows it with a Retry button instead of
    //     a white pane, and the rest of the plugin is unaffected.
    //
    // The two marker lines below stay in the part on purpose: the root build turns
    // them into the chunk (never into this bundle), while `packages/client`'s own
    // build still inlines them. `terminalVendorBundled` reads the bindings only
    // through `typeof`, so the aggregate bundle stays parseable without them.
    // @vendor-chunk: client.xterm.js
    // @vendor: @xterm/xterm lib/xterm.js as __vendorXterm
    // @vendor: @xterm/addon-fit lib/addon-fit.js as __vendorFit
    const TERMINAL_VENDOR_CHUNK = './client.xterm.js'
    const TERMINAL_VENDOR_CHUNK_FILE = 'client.xterm.js'
    const TERMINAL_VENDOR_GLOBAL = '__dshSshTerminalVendor'
    // Marks the <script> elements this loader creates for the fallback path, so a
    // later Retry can prove a node is ours before detaching it (a chunk script the
    // module system injected is not).
    const TERMINAL_VENDOR_SCRIPT_MARK = 'data-dsh-ssh-terminal-vendor-chunk'
    // Request-level bound for the plain-script fallback (w7b-chunk F-05). It
    // echoes the view's 20 s watchdog (63-terminal-view.js,
    // `TERMINAL_ENGINE_LOAD_TIMEOUT_MS`): the view owns the per-tab status, this
    // loader owns the page-level request, and the same deadline means a request
    // never outlives the status layer. Without it a script tag that fires neither
    // load nor error parked the promise and the element in <head> forever, and
    // every Retry appended another copy of the same URL.
    const TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS = 20000
    let terminalVendorCache = null
    let terminalVendorLoading = null
    // Plain-script requests that have not settled yet. Retry detaches their
    // elements (only nodes this loader created and marked) but never rejects the
    // abandoned promises: a <script> has no abort handle we own, so the request
    // keeps running, and its own deadline settles and cleans it up.
    const terminalVendorScriptPending = new Set()
    // Page-level "the engine has landed" subscribers (w6-engine-ux F8). A tab
    // that already failed cannot notice another tab's later success by itself --
    // its own load promise is already settled rejected -- and a tab whose request
    // stalled only gets a status deadline (63) without cancelling the request.
    // Publishing here, once per page, wakes every waiting view so it can remount.
    const terminalVendorWaiters = new Set()

    // The aggregate twin passes a ready module object; the lazy/older shape is a
    // memoized factory. Both are accepted (and a chunk export may be either).
    function terminalVendorModule(value) {
      return typeof value === 'function' ? value() : value
    }

    function terminalVendorShape(xtermModule, fitModule) {
      const xterm = terminalVendorModule(xtermModule)
      const fit = terminalVendorModule(fitModule)
      if (!xterm || typeof xterm.Terminal !== 'function') {
        throw new Error('terminal engine chunk exported no xterm Terminal')
      }
      if (!fit || typeof fit.FitAddon !== 'function') {
        throw new Error('terminal engine chunk exported no FitAddon')
      }
      return { XTerm: xterm.Terminal, FitAddon: fit.FitAddon }
    }

    // Only the packages/client twin (or a hot-swapped eager bundle) defines these.
    function terminalVendorBundled() {
      if (typeof __vendorXterm === 'undefined' || typeof __vendorFit === 'undefined') return null
      return terminalVendorShape(__vendorXterm, __vendorFit)
    }

    // Document-relative URL of the chunk, derived exactly like the client module
    // system's own chunk URL: row.url is `<base>/??<id>/client.js&rev=<rev>`, and
    // the chunk route is `<base>/<id>/<chunk file>?rev=<rev>`.
    function terminalVendorChunkUrl(ownerId) {
      try {
        const boot = globalThis.__DSH_BOOT__
        const rows = boot && Array.isArray(boot.entries) ? boot.entries : []
        for (const row of rows) {
          if (!row || row.id !== ownerId || typeof row.url !== 'string') continue
          const resource = row.url.indexOf('/??')
          const revision = row.url.indexOf('&rev=', resource + 3)
          if (resource < 0 || revision < 0) return ''
          return `${row.url.slice(0, resource)}/${ownerId}/${TERMINAL_VENDOR_CHUNK_FILE}?${row.url.slice(revision + 1)}`
        }
      } catch {
        // A shell without the documented boot graph simply has no fallback URL.
      }
      return ''
    }

    /**
     * Detaches a plain-script fallback element exactly once. Only elements this
     * loader created and marked reach here; a `<script>` the module system
     * injected for `require.async` is not ours to touch, and removing a detached
     * node twice must stay a no-op (Retry may detach it, its deadline then settles
     * the request).
     */
    function terminalVendorScriptDetach(record) {
      if (!record || record.detached) return
      record.detached = true
      try {
        if (record.script && typeof record.script.remove === 'function') record.script.remove()
      } catch {
        // A document that refuses the removal must not mask the request result.
      }
    }

    function terminalVendorScript(url) {
      return new Promise((resolve, reject) => {
        const record = { script: null, timer: 0, settled: false, detached: false }
        const settle = (error) => {
          if (record.settled) return
          record.settled = true
          terminalVendorScriptPending.delete(record)
          if (record.timer) {
            clearTimeout(record.timer)
            record.timer = 0
          }
          terminalVendorScriptDetach(record)
          if (error) reject(error)
          else resolve()
        }
        const script = document.createElement('script')
        record.script = script
        script.async = true
        script.src = url
        script.setAttribute(TERMINAL_VENDOR_SCRIPT_MARK, '')
        script.addEventListener('load', () => { settle(null) }, { once: true })
        script.addEventListener('error', () => { settle(new Error(`terminal engine chunk failed to load: ${url}`)) }, { once: true })
        terminalVendorScriptPending.add(record)
        record.timer = setTimeout(() => {
          record.timer = 0
          settle(new Error(`terminal engine chunk script timed out after ${TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS} ms: ${url}`))
        }, TERMINAL_VENDOR_SCRIPT_TIMEOUT_MS)
        document.head.appendChild(script)
      })
    }

    // Reads the vendor object a previously executed chunk parked on the page
    // global. That global is the script-tag fallback's export and, after a plugin
    // hot reload, the only surviving copy of the engine: invalidating the module
    // entry re-runs this bundle (fresh variables) but the page global persists.
    // Returns null when nothing usable is parked there: a malformed global is not
    // a recovery option, so the caller keeps its original error.
    function terminalVendorFromGlobal() {
      try {
        const exported = globalThis[TERMINAL_VENDOR_GLOBAL]
        if (!exported) return null
        return terminalVendorShape(exported.__vendorXterm, exported.__vendorFit)
      } catch {
        return null
      }
    }

    // Loads the chunk once per page and normalizes it to { XTerm, FitAddon }.
    async function terminalVendorChunk(ownerId) {
      try {
        if (typeof require.async === 'function') {
          const exported = await require.async(TERMINAL_VENDOR_CHUNK)
          return terminalVendorShape(exported && exported.__vendorXterm, exported && exported.__vendorFit)
        }
        const url = terminalVendorChunkUrl(ownerId)
        if (!url) {
          throw new Error('terminal engine chunk loading is not supported by this DSH shell')
        }
        await terminalVendorScript(url)
        const exported = globalThis[TERMINAL_VENDOR_GLOBAL]
        return terminalVendorShape(exported && exported.__vendorXterm, exported && exported.__vendorFit)
      } catch (error) {
        // Recovery, not the primary path: the first execution of this page's
        // chunk has already parked a complete vendor on the global, so a
        // require.async()/script failure that only affects the RE-execution
        // (a shell that cannot re-register the module after invalidate, a
        // transient rel-fetch error) can still resolve from it. On a fresh page
        // there is no global, so a real transport/shape failure keeps rejecting
        // with the original error and the view shows its retry state.
        const recovered = terminalVendorFromGlobal()
        if (recovered) return recovered
        throw error
      }
    }

    // Publishes the engine once per page and wakes every waiting view. The first
    // success wins: a late resolution of an earlier stalled request must not
    // replace the engine a newer attempt installed, nor notify the page twice.
    function terminalVendorPublish(vendor) {
      if (!terminalVendorCache) {
        terminalVendorCache = vendor
        terminalVendorNotifyReady()
      }
      return terminalVendorCache
    }

    function terminalVendorNotifyReady() {
      // Snapshot then clear: a listener unsubscribes itself while it runs, and a
      // listener that throws must not starve the other waiting tabs.
      const waiters = [...terminalVendorWaiters]
      terminalVendorWaiters.clear()
      for (const waiter of waiters) {
        try { waiter() } catch { /* keep the other waiting tabs alive */ }
      }
    }

    /**
     * Page-level "the engine chunk landed" notification (w6-engine-ux F8).
     *
     * The view subscribes while its mount effect is still waiting for the engine
     * -- including after a failure, which is what lets a failed tab follow a later
     * success in another tab. Returns an unsubscribe for the effect cleanup. The
     * event fires once per page and is NOT replayed: a caller that can mount after
     * the engine landed checks `terminalVendorReady()` first (the mount effect
     * does), and a subscriber added after that point must unsubscribe on unmount.
     */
    function onTerminalVendorReady(callback) {
      if (typeof callback !== 'function') return () => {}
      if (terminalVendorCache) return () => {}
      terminalVendorWaiters.add(callback)
      return () => { terminalVendorWaiters.delete(callback) }
    }

    /**
     * Retry entry point for the view: forgets an in-flight single-flight load so
     * the next `loadTerminalVendor()` starts a FRESH request. The old request is
     * not cancelled (a `require.async` load has no abort handle we own, and a
     * `<script>` is not abortable either); if it ever lands it still publishes,
     * because the first success wins. The identity guard in `loadTerminalVendor`
     * keeps the abandoned attempt's completion from clearing a newer attempt's
     * slot.
     *
     * The plain-script fallback's elements are ours to clean, though: leftover
     * same-URL `<script>` nodes must not stack in `<head>` on every Retry. Only
     * tracked, marked nodes are detached; the abandoned request keeps running and
     * is settled by its own bounded deadline (w7b-chunk F-05).
     */
    function terminalVendorRetryLoad() {
      terminalVendorLoading = null
      for (const record of terminalVendorScriptPending) terminalVendorScriptDetach(record)
    }

    // Cached, single-flight, retryable: a rejected load clears the pending slot so
    // the view's Retry button simply calls this again. A malformed EAGER vendor
    // (the aggregate twin, or a hot-swapped bundle that defines broken bindings)
    // is reported as a rejected promise, never a synchronous throw: the view does
    // `void loadTerminalVendor().then(...)`, so a throw here would bypass its
    // failure/retry state and surface as an effect error (w5a-chunk F7).
    function loadTerminalVendor() {
      if (terminalVendorCache) return Promise.resolve(terminalVendorCache)
      if (terminalVendorLoading) return terminalVendorLoading
      let bundled
      try {
        bundled = terminalVendorBundled()
      } catch (error) {
        return Promise.reject(error)
      }
      if (bundled) return Promise.resolve(terminalVendorPublish(bundled))
      const pending = terminalVendorChunk(name).then((vendor) => terminalVendorPublish(vendor))
      // Clear only this attempt's slot (see terminalVendorRetryLoad): an abandoned
      // request settling late must never clear a newer attempt's single-flight
      // promise and let a third concurrent request start.
      const loading = pending.finally(() => {
        if (terminalVendorLoading === loading) terminalVendorLoading = null
      })
      terminalVendorLoading = loading
      return loading
    }

    // Synchronous probe for the mount effect: null until the chunk has landed.
    function terminalVendorReady() {
      return terminalVendorCache
    }
