// part: 30-styles -- terminal stylesheet
    // ── terminal ────────────────────────────────────────────────────────────
    // Spec D.5. `sshR-terminal` is the tab body (a flex column so the status bar
    // can take the bottom strip only while the session is not live); the xterm
    // widget tree itself is styled by the vendored xterm.css and is not touched.
    // The body is content-box so FitAddon's computed parent width/height excludes
    // its 8px padding; otherwise cols/rows overshoot and a scrollbar appears.
    // Colours stay on --dsw-alias-* tokens so dark/light follow the host.
    //
    // The split package owns its stylesheet: `addTerminalCss` is a local writer
    // (never lib/client/30-styles.js's `addCss`, which belongs to the aggregate
    // client). It records the text in a module-local list and, when the document
    // has a <head>, appends one <style> node; the disposer removes exactly that
    // list entry and that node.
    const TERMINAL_CSS = `
.sshR-terminal{display:flex;height:100%;min-height:0;flex-direction:column;background:var(--dsw-alias-bg-base)}
.sshR-terminal-body{box-sizing:content-box;flex:1;min-height:0;padding:8px;overflow:hidden}
.sshR-terminal-body .xterm{height:100%}
.sshR-terminal-status{display:flex;flex:none;min-height:24px;align-items:center;gap:8px;padding:0 8px;border-top:1px solid var(--dsw-alias-border-l1);font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}
.sshR-terminal-status-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-terminal-status-actions{display:flex;flex:none;align-items:center;gap:6px;margin-left:auto}
.sshR-terminal-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sshR-terminal-menu{position:fixed;z-index:1200}
/* The scrollbar keeps the host's thin-token treatment instead of xterm's
   default square thumb: scrollbar-width/-color cover the modern engines and
   the webkit pseudo elements the rest. */
.sshR-terminal-body .xterm-viewport{scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2) transparent}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar{width:8px;height:8px}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar-track{background:transparent}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar-thumb{border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-scrollbar-bg-l2)}
.sshR-terminal-body .xterm-viewport::-webkit-scrollbar-thumb:hover{background:var(--dsw-alias-scrollbar-hover-l2)}
`

    const terminalCssEntries = []

    function addTerminalCss(text) {
      const css = String(text || '')
      if (!css) return () => {}
      const entry = { text: css, node: null }
      terminalCssEntries.push(entry)
      try {
        if (typeof document !== 'undefined' && document && document.head && typeof document.createElement === 'function') {
          const node = document.createElement('style')
          node.setAttribute('data-dsh-ssh-terminal', '')
          node.textContent = css
          document.head.appendChild(node)
          entry.node = node
        }
      } catch {
        // a missing <head> costs styling only, never the tab
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        const index = terminalCssEntries.indexOf(entry)
        if (index >= 0) terminalCssEntries.splice(index, 1)
        const node = entry.node
        entry.node = null
        try {
          if (node && typeof node.remove === 'function') node.remove()
          else if (node && node.parentNode) node.parentNode.removeChild(node)
        } catch {
          // the shell already dropped the node
        }
      }
    }
