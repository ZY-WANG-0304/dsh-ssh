// part: 99-footer -- loader epilogue
    // Same epilogue shape as the aggregate 99-footer.js and the split terminal
    // package: the loader reads `name`, `inject` and `apply` off the module
    // exports. `t` is exported so a browser-free test can reuse the package's own
    // dictionary without a second locale implementation.
    //
    // S4 also exports the real entry points copied from 84: `open` (the aggregate
    // `openWorkspaceFiles`, ready for a host to wire a "查看文件" action),
    // `remoteFilesAddress` / `remoteFileAddress` (address builders) and
    // `parseRemoteAddress`. Entry wiring itself is out of scope: no aggregate
    // part loads in split mode, so nothing calls `open` yet.
    exports.name = PACKAGE_NAME
    exports.NS = PACKAGE_NAME
    exports.inject = ['slots']
    exports.apply = apply
    exports.t = t
    exports.open = openWorkspaceFiles
    exports.remoteFilesAddress = remoteFilesAddress
    exports.remoteFileAddress = remoteFileAddress
    exports.parseRemoteAddress = parseRemoteAddress
    return module.exports
  }
})
