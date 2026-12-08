// part: 99-footer -- loader epilogue
    // Same epilogue shape as the aggregate 99-footer.js: the loader reads `name`,
    // `inject` and `apply` off the module exports. `open`/`parseAddress`/
    // `address` are the tab opener and its address codec; `t` and
    // `writeClipboard` are the package's own locale and clipboard helpers, so a
    // sibling package (or the M1 test) can reuse them without a second
    // dictionary. `view` is the xterm tab body component (60-view) so a test can
    // assert the slot renders it instead of a shell. Nothing here reaches into
    // another package.
    exports.name = PACKAGE_NAME
    exports.NS = PACKAGE_NAME
    exports.inject = ['slots']
    exports.apply = apply
    exports.open = openRemoteTerminal
    exports.parseAddress = parseTerminalAddress
    exports.address = terminalAddress
    exports.t = t
    exports.writeClipboard = terminalWriteClipboard
    exports.view = TerminalTabView
    // Poll-scheduler seam (M2): the scheduler owns module-local state
    // (`terminalPollers`, `terminalPollState`) that no Host route exposes, so a
    // browser-free test can only drive it from here. `attach` returns the detach
    // closure the view uses on unmount. Not part of the Host contract.
    exports.poller = {
      attach: terminalAttachPoller,
      forget: terminalForgetSession,
      size: () => terminalPollers.size
    }
    return module.exports
  }
})
