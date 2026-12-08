// part: 00-header -- files client loader registration and shared prelude
// Client half of @looooong/dsh-ssh-files (split files capability package).
//
// One surface: the right-sidebar files tabs (a remote file tree tab and a file
// preview tab, both served by the Host half of this package). The split package
// is self-contained: it never reads another package's client globals,
// dictionaries or stylesheet. The only cross-package contract is the Host
// service/route surface.
//
// Client entries are classic scripts registered through window.__ModuleLoader__;
// the factory receives a synchronous `require`.
window.__ModuleLoader__.load({
  id: '@looooong/dsh-ssh-files',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback } = React
    const PACKAGE_NAME = '@looooong/dsh-ssh-files'

    // ── shell primitives ───────────────────────────────────────────────────
    // Same tolerant loader the aggregate client uses (35-ui-primitives): never
    // destructure at module top level and never import component CSS. A missing
    // primitives module must cost atoms only, not the whole files package.
    //
    // "Available" means the three atoms exist and can be rendered, NOT that they
    // are plain functions: DSH 0.2.2-rc.5 exports Button/Input as forwardRef
    // objects, and React.createElement renders those. Requiring
    // typeof === 'function' wrongly forced the fallback controls.
    function loadDshPrimitives(load) {
      try {
        const ui = load('@deepseek-ai/dsh-client-ui-primitives')
        if (!ui || ui.Button == null || ui.Input == null || ui.Modal == null) return null
        return ui
      } catch (error) {
        return null
      }
    }

    const DshUI = loadDshPrimitives(require)

    // ── S4 seams ───────────────────────────────────────────────────────────
    // `runtimeCtx` is written here when 90-apply installs the client; the copied
    // 84-remote-files part (S4) reads it through `runtimeCtx?.get?.('sidebarRight')`
    // to register the real close handler. `remoteFilesTabReady` is the shared
    // readiness bit: 90-apply sets it once the placeholder tab registry took the
    // registration, and 84/91 can gate work on it. Both are declared here (not in
    // 84) so S4 can copy 84 verbatim minus its own declaration line.
    let runtimeCtx = null
    let remoteFilesTabReady = false
