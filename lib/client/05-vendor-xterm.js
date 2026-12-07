// part: 05-vendor-xterm -- vendored xterm.js UMD core + fit addon (lazy bodies injected by the build)
    // ── vendored terminal engine (C7/F-02: lazy) ────────────────────────────
    // The client is a classic browser script: there is no package resolution at
    // runtime, so `npm run build:client` inlines the UMD builds of the packages
    // the terminal UI needs. Each marker line below is build metadata: the build
    // replaces it with a memoized lazy factory that evaluates that UMD bundle
    // against a private `module`/`exports` pair (and a `self` alias of
    // `globalThis`), so nothing ever leaks onto `window`.
    //
    // The factory body is only compiled and executed on the first call, and this
    // part calls it from `loadTerminalVendor()` -- i.e. when 63 opens the first
    // terminal tab, not when the plugin module loads. A session that never opens
    // a terminal never pays for the ~289 KB xterm parse/eval. The aggregate
    // packages/client twin inlines the same markers eagerly (a module object) and
    // a hot-swapped older bundle may pass the same shape, so `terminalVendorModule`
    // accepts a lazy factory or a ready module.
    //
    // Versions are pinned in package.json (devDependencies); the build verifies
    // the installed version against that pin and records it in a comment. Re-run
    // `npm run build:client` after changing the pin.
    //
    // Public part-scope names for the rest of the client:
    //   loadTerminalVendor() -- { XTerm, FitAddon }, loads the engine on first use
    // @vendor: @xterm/xterm lib/xterm.js as __vendorXterm
    // @vendor: @xterm/addon-fit lib/addon-fit.js as __vendorFit
    let terminalVendorCache = null
    function terminalVendorModule(value) {
      return typeof value === 'function' ? value() : value
    }
    function loadTerminalVendor() {
      if (terminalVendorCache) return terminalVendorCache
      const xterm = terminalVendorModule(__vendorXterm)
      const fit = terminalVendorModule(__vendorFit)
      const vendor = { XTerm: xterm.Terminal, FitAddon: fit.FitAddon }
      terminalVendorCache = vendor
      return vendor
    }
