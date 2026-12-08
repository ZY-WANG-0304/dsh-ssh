// part: 25-clipboard -- clipboard write with the DOM fallback
    // ── clipboard ───────────────────────────────────────────────────────────
    // Copied verbatim from the aggregate 87-hover-patch.js (hoverWriteClipboard*)
    // and renamed: the split package must not depend on the hover package, so it
    // owns its own writer. Same contract: an empty value resolves `false` without
    // touching the DOM, the async clipboard API is preferred, and the
    // `document.execCommand('copy')` textarea path is the fallback.
    function terminalWriteClipboardFallback(value) {
      try {
        const area = document.createElement('textarea')
        area.value = value
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.top = '-1000px'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = typeof document.execCommand === 'function' && document.execCommand('copy') === true
        area.remove()
        return ok
      } catch {
        return false
      }
    }

    function terminalWriteClipboard(text) {
      const value = String(text == null ? '' : text)
      if (!value) return Promise.resolve(false)
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          return navigator.clipboard.writeText(value).then(
            () => true,
            () => terminalWriteClipboardFallback(value)
          )
        }
      } catch {
        // fall through to the DOM copy path
      }
      return Promise.resolve(terminalWriteClipboardFallback(value))
    }
