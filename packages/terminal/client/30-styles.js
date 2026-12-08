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
    // (never the aggregate 30-styles.js's `addCss`, which belongs to the aggregate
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
/* Config-menu controls lifted from the aggregate stylesheet (30-styles.js
   L24-36 and 31-styles-base.js L160-166) but only the rules this package's
   markup uses: .sshR-btn small ghost for the status bar and
   .sshR-menu/.sshR-menu-item for the popup. Tokens only, like the originals. */
.sshR-btn{appearance:none;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:28px;border:0.5px solid transparent;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--ssh-label);padding:0 10px;font-family:var(--dsw-font-family);font-size:var(--dsw-font-xxs-12-font-size);line-height:var(--dsw-font-xxs-12-line-height);cursor:pointer;white-space:nowrap;transition:background-color .12s ease,color .12s ease}
.sshR-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-btn:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.sshR-btn:disabled{opacity:.4;cursor:not-allowed}
.sshR-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sshR-btn.small{height:24px;padding:0 8px;font-size:var(--dsw-font-xxxs-11-font-size);line-height:var(--dsw-font-xxxs-11-line-height)}
.sshR-btn.ghost{background:transparent;border-color:transparent}
.sshR-btn.ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sshR-menu{display:flex;min-width:168px;flex-direction:column;gap:2px;padding:4px;border-radius:var(--dsw-radius-lg);background:var(--dsw-menu-surface-fill);box-shadow:var(--dsw-elevation-panel);-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter);backdrop-filter:var(--dsw-menu-backdrop-filter)}
.sshR-menu-item{display:flex;min-width:0;align-items:center;gap:8px;height:28px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:var(--dsw-font-xs-13-font-size);line-height:var(--dsw-font-xs-13-line-height);text-align:left;cursor:pointer;white-space:nowrap}
.sshR-menu-item:hover:not(:disabled),.sshR-menu-item:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}
.sshR-menu-item:disabled{cursor:not-allowed;opacity:.45}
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
