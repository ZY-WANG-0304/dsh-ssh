// part: 30-styles -- files stylesheet writer + installFilesStyles() (S4 real CSS)
    // ── files stylesheet ───────────────────────────────────────────────────
    // The split package owns its stylesheet: `addFilesCss` is a local writer
    // (never the aggregate 30-styles.js's `addCss`, which belongs to the aggregate
    // client). It creates one <style data-dsh-ssh-css="dsh-ssh-files"> node,
    // removes a stale node for the same id before appending (a bundle re-apply on
    // reload must not stack a second copy), records the text in a module-local
    // list and returns a disposer that removes exactly that list entry and node.
    //
    // S4: the placeholder sheet is gone. The real CSS lives in the four style
    // shards (32 system, 31 atoms, 35 files, 36 transfers) and is mounted through
    // installFilesStyles() below.
    const FILES_CSS_ID = 'dsh-ssh-files'

    const filesCssEntries = []

    function addFilesCss(text) {
      const css = String(text || '')
      if (!css) return () => {}
      const entry = { text: css, node: null }
      filesCssEntries.push(entry)
      try {
        if (typeof document !== 'undefined' && document && document.head && typeof document.createElement === 'function') {
          const existing = typeof document.querySelector === 'function'
            ? document.querySelector(`style[data-dsh-ssh-css="${FILES_CSS_ID}"]`)
            : null
          if (existing && typeof existing.remove === 'function') existing.remove()
          const node = document.createElement('style')
          node.setAttribute('data-dsh-ssh-css', FILES_CSS_ID)
          node.textContent = css
          document.head.appendChild(node)
          entry.node = node
        }
      } catch {
        // a missing <head> costs styling only, never the tabs
      }
      let active = true
      return () => {
        if (!active) return
        active = false
        const index = filesCssEntries.indexOf(entry)
        if (index >= 0) filesCssEntries.splice(index, 1)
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

    // ── installFilesStyles ─────────────────────────────────────────────────
    // The four style shards declare `const CSS_SYSTEM/CSS_ATOMS/CSS_FILES/CSS_TRANSFERS`
    // at factory scope, but this part (30) is concatenated BEFORE 31/32/35/36, so a
    // top-level `const FILES_CSS = [CSS_SYSTEM, …].join()` would read them inside
    // the temporal dead zone and white-screen the whole shell. The join therefore
    // happens here, at call time, after every shard has been initialised. The order
    // matches the aggregate's execution order: 30-styles (system) → 31 → 38 → 39.
    function installFilesStyles() {
      const css = [CSS_SYSTEM, CSS_ATOMS, CSS_FILES, CSS_TRANSFERS].join('\n')
      return addFilesCss(css)
    }
