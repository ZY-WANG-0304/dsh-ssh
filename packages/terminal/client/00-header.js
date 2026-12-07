// part: 00-header -- terminal client loader registration and shared prelude
// Client half of @looooong/dsh-ssh-terminal (split terminal capability package).
//
// One surface: the right-sidebar terminal tab (a view over a remote PTY owned by
// the Host half of this package). The split package is self-contained: it never
// reads another package's client globals, dictionaries or stylesheet. The only
// cross-package contract is the Host service/route surface, and the optional
// `sshRemoteTerminal` client service exposed by 90-apply.
//
// Client entries are classic scripts registered through window.__ModuleLoader__;
// the factory receives a synchronous `require`.
window.__ModuleLoader__.load({
  id: '@looooong/dsh-ssh-terminal',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback } = React
    const PACKAGE_NAME = '@looooong/dsh-ssh-terminal'

    // ── shell primitives ───────────────────────────────────────────────────
    // Same tolerant loader the aggregate client uses (35-ui-primitives): never
    // destructure at module top level and never import component CSS. A missing
    // primitives module must cost atoms only, not the whole terminal package.
    function loadDshPrimitives(load) {
      try {
        const ui = load('@deepseek-ai/dsh-client-ui-primitives')
        if (!ui || typeof ui.Button !== 'function' || typeof ui.Input !== 'function' || typeof ui.Modal !== 'function') return null
        return ui
      } catch (error) {
        return null
      }
    }

    const DshUI = loadDshPrimitives(require)
