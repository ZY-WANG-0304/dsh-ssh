// part: 87-hover-patch -- remote path in DSH's own hover cards, workspace picker and row copy
    // DSH projects every remote project as a real local Workspace whose path is
    // an anchor directory (`<store.root>/anchors/<safeId>`). The plugin's own row
    // menu and actions can show the real remote path (86), but three DSH-owned
    // surfaces keep leaking the anchor: the workspace-row hover card (path text
    // and the "copy path" payload), the session-row hover card (cwd text; its
    // copy label copies the session title, which is left alone), and the
    // workspace picker (path suffix and `title` attribute when two item titles
    // collide).
    //
    // This part rewrites the rendered text in place. It never touches
    // Workspace.path or Workspace.title (they are the workspace identity and the
    // rename base), never changes DSH and never intercepts anything outside the
    // hover card's own copy root. Copies are corrected with a capturing
    // click/keydown handler on that root (aria-label "${label}: <anchor path>",
    // the hover card's copyText is row.cwd). The patch runs synchronously inside
    // the MutationObserver callback and only over the subtrees DSH just added or
    // retitled, so the rewritten path is on screen in the same frame.
    //
    // When an anchor cannot be resolved (overview not loaded yet, or a project
    // that was just deleted), the patch shows a placeholder instead of the local
    // anchor path and retries: on /overview updates, on visibility, and on a
    // bounded backoff timer. It never disables itself because of a miss; the
    // only teardown reasons are a DSH version change, an uninstall or repeated
    // exceptions. The row menu/action wiring lives in 86; this part exports
    // openWorkspaceTerminal / copyWorkspaceRemotePath for it.
    Object.assign(DICT.zh, {
      'row.openTerminal': '在设备上打开终端',
      'row.copyRemotePath': '复制远端路径',
      'row.copiedRemotePath': '已复制路径',
      'row.copyPathPending': '远端路径还未就绪，请稍后重试'
    })
    Object.assign(DICT.en, {
      'row.openTerminal': 'Open terminal on device',
      'row.copyRemotePath': 'Copy remote path',
      'row.copiedRemotePath': 'Path copied',
      'row.copyPathPending': 'Remote path is not ready yet, try again in a moment'
    })

    // Marks a node this patch owns. Only nodes carrying the mark are considered
    // by the capturing copy handler, so the patch cannot hijack unrelated copy
    // buttons that happen to show a path.
    const HOVER_PATCH_ATTR = 'data-dsh-ssh-hover-patched'
    const HOVER_PATCH_VALUE = 'remote-path'
    // Set while the node shows the placeholder instead of the real path, so a
    // support screenshot makes the degraded state visible.
    const HOVER_MASK_ATTR = 'data-dsh-ssh-hover-masked'
    // Terminal tab contract (spec D.4, owned by 61-terminal-tab.js).
    const HOVER_TERMINAL_KIND = 'dsh-ssh-remote-terminal'
    const HOVER_TERMINAL_PREFIX = 'dsh-resource://ssh-terminal/'
    // Only `<store root>/ssh-remote/anchors/...` counts as "the plugin's anchor
    // leaked"; a local project that happens to live in a folder named `anchors`
    // must never be touched.
    const HOVER_ANCHOR_MARK = /ssh-remote[\\/]+anchors[\\/]/iu
    const HOVER_BARE_ID = /^[a-z0-9._-]{1,40}$/u
    // Shape of a plugin workspace id / anchor directory name (`ws-<base36>-<hex>`).
    // A picker suffix of this shape is this plugin's anchor, not a local folder.
    const HOVER_WS_ID = /^ws-[a-z0-9]{1,20}-[a-z0-9]{1,12}$/u
    const HOVER_MAX_TEXT = 4096
    // What a value shows while its real path is unknown. A visible ellipsis is
    // better than a local anchor path, and it tells the user something is
    // missing (spec S.3: no anchor, show nothing real).
    const HOVER_MASK = '…'
    const HOVER_RETRY_BASE_MS = 1200
    const HOVER_RETRY_MAX_MS = 5000
    const HOVER_RETRY_ATTEMPTS = 12

    const hoverPatchState = {
      installed: false,
      active: false,
      errors: 0,
      version: '',
      lastRefreshAt: 0,
      observer: null,
      retryTimer: null,
      retryDelay: HOVER_RETRY_BASE_MS,
      retryAttempts: 0,
      retrying: false,
      gaveUpLogged: false,
      masked: new Set(),
      // Pending terminal-tab retry handles (hoverTerminalFallback). Kept in a
      // set like `masked` so hoverDeactivatePatch cancels every chain still
      // waiting; a bare handle here kept firing after the patch was stopped.
      terminalTimers: new Set(),
      unsubscribeMeta: null,
      onVisibility: null,
      terminalInfoShown: false
    }

    // ---- pure helpers: path normalization + matching (no DOM access) ----

    function hoverEscapeRegExp(value) {
      return String(value == null ? '' : value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    }

    // Mirrors lib/util.js safeId(): the anchor directory DSH and the plugin both
    // derive from the plugin workspace id.
    function hoverSafeId(value) {
      const text = String(value == null ? '' : value)
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/gu, '-')
        .replace(/^-+|-+$/gu, '')
        .slice(0, 40)
      return text || 'ws'
    }

    // One regex that finds this exact anchor path with either separator style,
    // any case (Windows paths are case-insensitive; for POSIX a case-only
    // mismatch cannot be a different user path in practice) and with or without
    // its leading separator. Anchor paths from the Host may contain spaces.
    function hoverAnchorRegex(anchorPath) {
      const text = String(anchorPath == null ? '' : anchorPath)
      if (!text.trim()) return null
      const source = text
        .split(/([\\/]+)/u)
        .map((part) => (/^[\\/]+$/u.test(part) ? '[\\\\/]+' : hoverEscapeRegExp(part)))
        .join('')
      if (!/[A-Za-z0-9]/u.test(source)) return null
      try {
        return new RegExp(source, 'iu')
      } catch {
        return null
      }
    }

    // The real remote path shown to the user, verbatim: spec J.5.1 shows Linux
// `/home/u/proj` and a Windows path exactly as it is. Only trailing separators
// are trimmed; the drive letter, the home directory and the separator style are
// never rewritten (`~` is deliberately not used, unlike DSH's own display of the
// *local* anchor path).
    function hoverDisplayRemotePath(workspace) {
      let path = String(workspace?.displayPath || workspace?.remotePath || '').trim()
      const name = String(workspace?.name || '').trim()
      if (/^[\\/]+$/u.test(path)) path = ''
      else if (path.length > 1) path = path.replace(/[\\/]+$/u, '')
      return path || name
    }

    function hoverRemoteCopyPath(workspace, display) {
      return String(workspace?.remotePath || '').trim()
        || String(display || '').trim()
        || String(workspace?.name || '').trim()
        || ''
    }

    function hoverWorkspaceRows() {
      try {
        const meta = typeof rowMeta === 'undefined' ? null : rowMeta
        if (meta && Array.isArray(meta.workspaces)) return meta.workspaces
      } catch {
        // 82 owns the /overview cache; a missing one just means "nothing to map"
      }
      return []
    }

    // anchor path -> workspace, plus the regex list used for exact matching.
    // Built through hoverCachedMaps() and keyed on the /overview version: a
    // renamed/moved project shows up on the next refresh, not on every mutation.
    function hoverPatchMaps() {
      const maps = { byId: new Map(), workspaces: [], regexes: [] }
      for (const workspace of hoverWorkspaceRows()) {
        if (!workspace || typeof workspace !== 'object' || workspace.id == null) continue
        maps.workspaces.push(workspace)
        maps.byId.set(hoverSafeId(workspace.id), workspace)
        const anchorPath = String(workspace.anchorPath || '').trim()
        if (!anchorPath) continue
        const tail = anchorPath.split(/[\\/]+/u).filter(Boolean).pop()
        if (tail) maps.byId.set(String(tail).toLowerCase(), workspace)
        for (const regex of hoverAnchorRegexes(anchorPath)) {
          maps.regexes.push({ workspace, regex })
        }
      }
      return maps
    }

    // The hover card renders `abbreviateHomePath(row.cwd, home)`, so a POSIX
    // anchor under the local home appears as `~` + the path after that home.
    // The client cannot read the host's home value, so every literal `~` variant
    // of this exact anchor path is matched (one per prefix depth); these are
    // derived from the anchor path itself, never from a shape.
    function hoverAnchorRegexes(anchorPath) {
      const text = String(anchorPath == null ? '' : anchorPath)
      const list = []
      const base = hoverAnchorRegex(text)
      if (base) list.push(base)
      if (!text.startsWith('/')) return list
      const parts = text.split('/').filter((part) => part !== '')
      const depth = Math.min(4, parts.length - 1)
      for (let k = 1; k <= depth; k += 1) {
        const regex = hoverAnchorRegex(`~/${parts.slice(k).join('/')}`)
        if (regex) list.push(regex)
      }
      return list
    }

    // WorkspacePicker suffix: DSH renders the trailing path segments that tell
    // same-titled rows apart, keeping the anchor path's own separators. Only a
    // value that is a whole-segment suffix of a known anchor path is accepted.
    function hoverResolvePickerSuffix(text, maps) {
      const candidate = text.replace(/[\\/]+/gu, '/').replace(/^\/+|\/+$/gu, '').toLowerCase()
      if (!candidate) return null
      for (const workspace of maps.workspaces) {
        const anchor = String(workspace.anchorPath || '')
          .trim()
          .replace(/[\\/]+/gu, '/')
          .replace(/\/+$/u, '')
          .toLowerCase()
        if (!anchor || !anchor.endsWith(`/${candidate}`)) continue
        // A workspace with no display path still owns this suffix: report it so
        // the caller masks instead of showing the anchor segments.
        return { workspace, display: hoverDisplayRemotePath(workspace) }
      }
      return null
    }

    // Resolves a rendered value to {workspace, display, start, end} or null.
    // `allowBareId` additionally accepts a WorkspacePicker path suffix (it only
    // shows the suffix when item titles collide).
    function hoverResolveValue(raw, maps, allowBareId) {
      const text = typeof raw === 'string' ? raw : String(raw == null ? '' : raw)
      if (!text || text.length > HOVER_MAX_TEXT) return null
      const trimmed = text.trim()
      if (!trimmed) return null
      // 1. exact anchor path of a known workspace, anywhere in the value (the
      //    hover path text itself or the copy label's "${label}: <path>").
      for (const entry of maps.regexes) {
        const match = entry.regex.exec(text)
        if (!match) continue
        const display = hoverDisplayRemotePath(entry.workspace)
        // The anchor is known but its display path is empty (record without
        // remotePath/name): never fall through to "not an anchor" and leave the
        // local spelling visible.
        if (!display) return { unresolved: true }
        return { workspace: entry.workspace, display, start: match.index, end: match.index + match[0].length }
      }
      // 2. a WorkspacePicker path suffix (`ws-x`, `anchors/ws-x`, ...): only a
      //    whole-segment suffix of a known anchor path counts, never a generic
      //    folder that merely happens to be called `anchors`.
      if (allowBareId === true) {
        const suffix = hoverResolvePickerSuffix(trimmed, maps)
        if (suffix) {
          if (!suffix.display) return { unresolved: true }
          const start = text.indexOf(trimmed)
          return { workspace: suffix.workspace, display: suffix.display, start, end: start + trimmed.length }
        }
        // A picker suffix can be the bare safeId when every trailing path
        // segment collides; fall back to the id map.
        const key = trimmed.toLowerCase()
        if (HOVER_BARE_ID.test(key)) {
          const workspace = maps.byId.get(key)
          if (workspace) {
            const display = hoverDisplayRemotePath(workspace)
            if (display) {
              const start = text.indexOf(trimmed)
              return { workspace, display, start, end: start + trimmed.length }
            }
            // Known workspace, empty display path: mask, do not leak the id.
            return { unresolved: true }
          }
        }
      }
      // 3. An anchor-shaped value that matches no workspace is a stale anchor
      //    (deleted/moved project, or an /overview that has not refreshed yet).
      //    The caller masks it and queues a retry instead of showing it; local
      //    paths that merely contain a folder named `anchors` never carry the
      //    `ssh-remote/` marker.
      return HOVER_ANCHOR_MARK.test(text) ? { unresolved: true } : null
    }

    function hoverLooksLikeAnchor(value) {
      return HOVER_ANCHOR_MARK.test(String(value || ''))
    }

    // What a value shows while its real path is still unknown. Nothing that
    // identifies this machine may stay on screen, so the anchor spelling is
    // replaced as a whole: a label prefix ("复制路径: ") is kept for a11y, the
    // path part becomes the placeholder. Returns '' when the value is not an
    // anchor at all (then the caller leaves it alone).
    //
    // `force` is for a value the resolver *knows* belongs to a workspace whose
    // display path is empty. A WorkspacePicker suffix (`anchors/ws-x`) has no
    // `/ssh-remote/anchors/` marker of its own, so the normal marker test would
    // return '' and leave the local path segments on screen forever. Only the
    // caller that got `{ unresolved: true }` may force this.
    function hoverMaskValue(value, force) {
      const text = String(value == null ? '' : value)
      if (!text) return ''
      // A label is `"<words>:"` followed by whitespace. The whitespace is what
      // tells it apart from a Windows drive prefix (`C:\...`), whose colon is
      // part of the path.
      const label = /^([^:：\r\n]{1,40}[:：])[ \t]+/u.exec(text)
      if (label) {
        const body = text.slice(label[0].length)
        if (HOVER_ANCHOR_MARK.test(body) || (force === true && body.trim())) {
          return label[1] + ' ' + HOVER_MASK
        }
      }
      if (HOVER_ANCHOR_MARK.test(text) || (force === true && text.trim())) return HOVER_MASK
      const trimmed = text.trim()
      if (trimmed && HOVER_WS_ID.test(trimmed) && trimmed.length === text.length) {
        return HOVER_MASK
      }
      return ''
    }

    // An unmapped anchor can simply mean the /overview cache is older than the
    // workspace that was just created. Ask 82 for a refresh; the placeholder
    // stays visible until the map can resolve it.
    function hoverRefreshMetaSoon() {
      const state = hoverPatchState
      const now = Date.now()
      if (now - state.lastRefreshAt < 2000) return
      state.lastRefreshAt = now
      try {
        if (typeof loadRowMeta === 'function') {
          const pending = loadRowMeta(true)
          if (pending && typeof pending.catch === 'function') pending.catch(() => {})
        }
      } catch {
        // row decoration keeps its own refresh loop; this is only a hint
      }
    }

    // DSH's boot manifest: `{ rev, release: { version, commit? }, entries }`.
    // The version is what a page upgrade changes; `rev` is a per-boot hash, used
    // only as a fallback so an unknown manifest still gives a stable value.
    function hoverDshVersion() {
      try {
        const boot = globalThis.__DSH_BOOT__
        if (!boot || typeof boot !== 'object') return ''
        const release = boot.release
        const version = release && typeof release === 'object' ? release.version : ''
        const value = version || boot.version || boot.appVersion || boot.rev
        return value ? String(value) : ''
      } catch {
        return ''
      }
    }

    // ---- DOM patching -----------------------------------------------------

    function hoverNodeText(node) {
      try {
        if (node.children && node.children.length > 0) return ''
        return String(node.textContent || '')
      } catch {
        return ''
      }
    }

    function hoverMarkNode(node) {
      try {
        if (node.getAttribute(HOVER_PATCH_ATTR) !== HOVER_PATCH_VALUE) {
          node.setAttribute(HOVER_PATCH_ATTR, HOVER_PATCH_VALUE)
        }
      } catch {
        // marker is best-effort
      }
    }

    function hoverTrimMarker(node) {
      try {
        const attrs = node.__dshSshHoverAttrs
        const hasText = node.__dshSshHoverText != null
        const hasAttr = Boolean(attrs && Object.keys(attrs).length > 0)
        const hasCopy = typeof node.__dshSshCopyPath === 'string' && node.__dshSshCopyPath !== ''
        if (!hasText && !hasAttr && !hasCopy && node.getAttribute(HOVER_PATCH_ATTR) !== null) {
          node.removeAttribute(HOVER_PATCH_ATTR)
        }
      } catch {
        // ignore
      }
    }

    function hoverNodeAttrs(node) {
      try {
        if (!node.__dshSshHoverAttrs || typeof node.__dshSshHoverAttrs !== 'object') node.__dshSshHoverAttrs = {}
        return node.__dshSshHoverAttrs
      } catch {
        return null
      }
    }

    function hoverDropTextPatch(node) {
      try {
        delete node.__dshSshHoverText
      } catch {
        // ignore
      }
      hoverTrimMarker(node)
    }

    // A hover card / session row path text node: replace the anchor path span, or
    // mask it while the overview cannot resolve it. Return codes: 1 patched,
    // -1 masked (retry pending), 0 nothing to do.
    function hoverPatchTextNode(node, maps, allowBareId) {
      if (!node || node.nodeType !== 1) return 0
      if (node.children && node.children.length > 0) return 0
      const value = hoverNodeText(node)
      const recorded = node.__dshSshHoverText
      if (recorded != null && recorded === value) {
        hoverMarkNode(node)
        return node.__dshSshHoverPending?.text ? -1 : 0
      }
      const resolved = hoverResolveValue(value, maps, allowBareId === true)
      if (!resolved) {
        // Defensive: a value that still looks like an anchor must never be left
        // visible just because a previous frame patched this node and React wrote
        // the anchor back (overview lost, workspace deleted between frames).
        if (hoverLooksLikeAnchor(value) || hoverMaskValue(value)) {
          return hoverMaskTextNode(node, value, allowBareId === true)
        }
        if (recorded != null) hoverDropTextPatch(node)
        hoverClearMask(node, 'text')
        return 0
      }
      if (resolved.unresolved) return hoverMaskTextNode(node, value, allowBareId === true, true)
      const next = value.slice(0, resolved.start) + resolved.display + value.slice(resolved.end)
      if (next === value) {
        if (recorded != null) hoverDropTextPatch(node)
        hoverClearMask(node, 'text')
        return 0
      }
      try {
        node.textContent = next
        node.__dshSshHoverText = next
      } catch {
        return 0
      }
      hoverClearMask(node, 'text')
      hoverMarkNode(node)
      return 1
    }

    // A `title` / `aria-label` value: replace only the path span, keeping any
    // label prefix ("复制路径: ") intact. When the node is the hover card's copy
    // root, remember the remote path for the capturing copy handler.
    function hoverPatchAttrNode(node, attr, maps) {
      if (!node || node.nodeType !== 1) return 0
      let value = ''
      try {
        value = node.getAttribute(attr) || ''
      } catch {
        return 0
      }
      const attrs = hoverNodeAttrs(node)
      if (!attrs) return 0
      const recorded = attrs[attr]
      if (recorded != null && recorded === value) {
        hoverMarkNode(node)
        return node.__dshSshHoverPending?.attrs?.[attr] ? -1 : 0
      }
      const resolved = hoverResolveValue(value, maps, false)
      if (!resolved) {
        // Same defensive rule as the text patch: React rewriting a patched
        // aria-label/title back to the anchor must re-enter the pending queue
        // instead of leaving the local path on a user-visible surface.
        if (hoverLooksLikeAnchor(value) || hoverMaskValue(value)) {
          return hoverMaskAttrNode(node, attr, value)
        }
        if (recorded != null) {
          delete attrs[attr]
          if (attr === 'aria-label') {
            hoverDetachCopyRoot(node)
            try {
              delete node.__dshSshCopyPath
              delete node.__dshSshCopyPending
            } catch {
              // ignore
            }
          }
          hoverTrimMarker(node)
        }
        hoverClearMask(node, attr)
        return 0
      }
      if (resolved.unresolved) return hoverMaskAttrNode(node, attr, value, true)
      const next = value.slice(0, resolved.start) + resolved.display + value.slice(resolved.end)
      if (next === value) {
        attrs[attr] = value
        if (attr === 'aria-label') hoverRememberCopyRoot(node, resolved, value)
        hoverClearMask(node, attr)
        hoverMarkNode(node)
        return 0
      }
      try {
        node.setAttribute(attr, next)
        attrs[attr] = next
      } catch {
        return 0
      }
      if (attr === 'aria-label') hoverRememberCopyRoot(node, resolved, value)
      hoverClearMask(node, attr)
      hoverMarkNode(node)
      return 1
    }

    // ---- masked (pending) state -------------------------------------------
    //
    // A node the patch had to mask is remembered here with its raw value, so a
    // later retry re-runs the normal patch over the real text instead of the
    // placeholder. The entry is per node and per field; the set is the retry
    // queue and is always emptied by hoverDeactivatePatch().

    function hoverRememberMask(node, key, entry) {
      let pending = node.__dshSshHoverPending
      if (!pending || typeof pending !== 'object') {
        pending = { text: null, attrs: {} }
        node.__dshSshHoverPending = pending
      }
      if (key === 'text') pending.text = entry
      else {
        if (!pending.attrs || typeof pending.attrs !== 'object') pending.attrs = {}
        pending.attrs[key] = entry
      }
      try {
        node.setAttribute(HOVER_MASK_ATTR, '1')
      } catch {
        // marker is best-effort
      }
      hoverPatchState.masked.add(node)
      hoverScheduleRetry()
      // Overview not ready is the common reason: ask 82 for a refresh now.
      if (hoverWorkspaceRows().length === 0) hoverRefreshMetaSoon()
    }

    function hoverFlagMasked(node, on) {
      try {
        if (on === true) node.setAttribute(HOVER_MASK_ATTR, '1')
        else if (node.getAttribute(HOVER_MASK_ATTR) !== null) node.removeAttribute(HOVER_MASK_ATTR)
      } catch {
        // marker is best-effort
      }
    }

    function hoverClearMask(node, key) {
      const pending = node.__dshSshHoverPending
      if (!pending) {
        hoverFlagMasked(node, false)
        return
      }
      if (key === 'text') pending.text = null
      else if (pending.attrs) delete pending.attrs[key]
      const empty = !pending.text && (!pending.attrs || Object.keys(pending.attrs).length === 0)
      if (!empty) return
      try {
        delete node.__dshSshHoverPending
      } catch {
        // ignore
      }
      hoverPatchState.masked.delete(node)
      hoverFlagMasked(node, false)
    }

    function hoverMaskTextNode(node, value, allowBareId, force) {
      const next = hoverMaskValue(value, force === true)
      if (!next || next === value) return 0
      try {
        node.textContent = next
        node.__dshSshHoverText = next
      } catch {
        return 0
      }
      hoverRememberMask(node, 'text', { raw: value, next, bare: allowBareId === true })
      hoverMarkNode(node)
      hoverFlagMasked(node, true)
      return -1
    }

    function hoverMaskAttrNode(node, attr, value, force) {
      const next = hoverMaskValue(value, force === true)
      if (!next || next === value) return 0
      try {
        node.setAttribute(attr, next)
      } catch {
        return 0
      }
      const attrs = hoverNodeAttrs(node)
      if (!attrs) return 0
      attrs[attr] = next
      hoverRememberMask(node, attr, { raw: value, next })
      // The card's copy root must not hand DSH's anchor payload to the clipboard
      // while the real path is unknown; hoverCopyFromRoot answers "not ready".
      if (attr === 'aria-label') hoverBlockCopyRoot(node, value)
      hoverMarkNode(node)
      hoverFlagMasked(node, true)
      return -1
    }

    // Same retry queue, driven by getters 82 pushes after every /overview
    // refresh and by a bounded backoff timer (disposed with the patch).
    function hoverScheduleRetry(delay) {
      const state = hoverPatchState
      if (!state.installed || !state.active) return
      if (state.retrying) return
      if (!state.masked.size) return
      if (state.retryTimer) return
      const wait = typeof delay === 'number' ? delay : state.retryDelay
      state.retryTimer = setTimeout(() => {
        state.retryTimer = null
        hoverRetryPending()
      }, Math.max(200, wait))
    }

    // Re-runs the normal patch over every masked node. Returns when nothing is
    // left masked; otherwise the caller schedules the next attempt.
    function hoverRetryPending() {
      const state = hoverPatchState
      if (!state.installed || !state.active) return
      try {
        if (state.retryTimer) clearTimeout(state.retryTimer)
      } catch {
        // ignore
      }
      state.retryTimer = null
      const nodes = [...state.masked]
      if (!nodes.length) {
        state.retryAttempts = 0
        state.retryDelay = HOVER_RETRY_BASE_MS
        return
      }
      if (typeof document !== 'undefined' && document.hidden) {
        hoverScheduleRetry()
        return
      }
      state.retryAttempts += 1
      state.retrying = true
      const maps = hoverCachedMaps()
      let remaining = 0
      try {
        for (const node of nodes) {
          let connected = false
          try {
            connected = node.isConnected === true
          } catch {
            connected = false
          }
          if (!connected) {
            state.masked.delete(node)
            continue
          }
          if (hoverRetryNode(node, maps)) remaining += 1
        }
      } finally {
        state.retrying = false
      }
      if (!remaining) {
        state.retryAttempts = 0
        state.retryDelay = HOVER_RETRY_BASE_MS
        state.gaveUpLogged = false
        return
      }
      if (state.retryAttempts >= HOVER_RETRY_ATTEMPTS) {
        // Not a permanent disable: the next /overview update or a visibility
        // change re-arms the queue. The placeholder stays visible meanwhile.
        if (!state.gaveUpLogged) {
          state.gaveUpLogged = true
          console.info(`[dsh-ssh-remote] ${remaining} hover path(s) still unresolved; retrying after the next /overview update`)
        }
        return
      }
      state.retryDelay = Math.min(HOVER_RETRY_MAX_MS, Math.round(state.retryDelay * 1.5))
      hoverScheduleRetry()
    }

    function hoverRetryNode(node, maps) {
      const pending = node.__dshSshHoverPending
      if (!pending) return false
      let unresolved = false
      if (pending.text) {
        try {
          if (hoverNodeText(node) !== pending.text.raw) node.textContent = pending.text.raw
        } catch {
          // ignore; the patch below re-reads whatever is there
        }
        if (hoverPatchTextNode(node, maps, pending.text.bare === true) === -1) unresolved = true
      }
      const attrs = pending.attrs && typeof pending.attrs === 'object' ? Object.keys(pending.attrs) : []
      for (const attr of attrs) {
        try {
          if ((node.getAttribute(attr) || '') !== pending.attrs[attr].raw) node.setAttribute(attr, pending.attrs[attr].raw)
        } catch {
          // ignore
        }
        if (hoverPatchAttrNode(node, attr, maps) === -1) unresolved = true
      }
      return unresolved
    }

    // Remember the remote copy target on the card's copy root and intercept its
    // click/keydown there. The clipboard always gets the full `remotePath`, never
    // the display form.
    function hoverRememberCopyRoot(node, resolved, rawValue) {
      if (!hoverLooksLikeCopyRoot(node, rawValue)) return
      try {
        node.__dshSshCopyPath = hoverRemoteCopyPath(resolved.workspace, resolved.display)
        delete node.__dshSshCopyPending
      } catch {
        return
      }
      hoverAttachCopyRoot(node)
    }

    // Copy root whose aria-label had to be masked: no path is known yet, so the
    // handler must swallow the click instead of letting DSH copy row.cwd.
    function hoverBlockCopyRoot(node, rawValue) {
      if (!hoverLooksLikeCopyRoot(node, rawValue)) return
      try {
        node.__dshSshCopyPath = ''
        node.__dshSshCopyPending = true
      } catch {
        return
      }
      hoverAttachCopyRoot(node)
    }

    // The copy root of a DSH hover card is the focusable ancestor that renders
    // the hover content and carries `aria-label="${copyLabel}: ${copyText}"`.
    //
    // A built CSS module keeps the local class names after a hash, but not a
    // file prefix: the live card root is `_card_<hash> _copyable_<hash>`, not
    // `HoverCard_card`. The `copyable` class and the label shape are therefore
    // the stable signals; descendant hover classes are only a fallback for a
    // card whose class map skipped both.
    const HOVER_COPY_LABEL = /^[^:：\r\n]{1,40}[:：][ \t]+/u

    function hoverLooksLikeCopyRoot(node, rawValue) {
      try {
        const focusable = node.getAttribute('role') === 'button'
          || node.tagName === 'BUTTON'
          || node.tagName === 'A'
          || node.hasAttribute('tabindex')
        if (!focusable) return false
        if (node.matches && node.matches('[class*="hover"], [class*="Hover"], [class*="copyable"]')) return true
        if (node.querySelector && node.querySelector('[class*="hover"], [class*="Hover"], [class*="copyable"]')) return true
        const value = rawValue == null ? node.getAttribute('aria-label') : rawValue
        if (!value || !HOVER_COPY_LABEL.test(String(value))) return false
        // A copy button labelled with an anchor (or a masked anchor) is this
        // card even if DSH renamed its CSS module between releases.
        return hoverLooksLikeAnchor(value) || hoverMaskValue(value, true) !== ''
      } catch {
        return false
      }
    }

    function hoverCopyBlocked(event) {
      if (!hoverPatchState.active) return true
      if (!event || event.defaultPrevented) return true
      if (event.altKey || event.ctrlKey || event.metaKey) return true
      return false
    }

    function hoverCopyFromRoot(root, event) {
      const path = String(root.__dshSshCopyPath || '')
      if (!path) {
        // Masked aria-label: the anchor path is the only thing DSH would copy,
        // and it must never reach the clipboard. Answer "not ready" instead.
        if (hoverPatchState.active && root.__dshSshCopyPending === true) {
          event.preventDefault()
          if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
          event.stopPropagation()
          hoverCopyFeedback(root, 'row.copyPathPending')
        }
        return
      }
      // Text selection inside the card is not a copy request; DSH's own handler
      // skips it too, so leave the event alone.
      try {
        const selection = window.getSelection()
        if (selection && !selection.isCollapsed) {
          for (let i = 0; i < selection.rangeCount; i += 1) {
            if (selection.getRangeAt(i).intersectsNode(root)) return
          }
        }
      } catch {
        // selection API unavailable; treat it as a click
      }
      // The hover card's own handler copies row.cwd (the anchor path). Capture
      // on the copy root runs before the card's React handler, so the default is
      // cancelled and the remote path is written instead.
      event.preventDefault()
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
      event.stopPropagation()
      void hoverWriteClipboard(path).then((ok) => {
        if (ok) hoverCopyFeedback(root)
      })
    }

    // Listeners live on the copy root itself (capture phase) instead of on the
    // document, so nothing outside the hover card can ever reach this handler.
    function hoverAttachCopyRoot(node) {
      try {
        if (node.__dshSshCopyHandler) return
        const onClick = (event) => {
          if (hoverCopyBlocked(event)) return
          if (typeof event.button === 'number' && event.button !== 0) return
          hoverCopyFromRoot(node, event)
        }
        const onKey = (event) => {
          if (hoverCopyBlocked(event)) return
          if (event.repeat) return
          const key = event.key
          if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return
          hoverCopyFromRoot(node, event)
        }
        node.__dshSshCopyHandler = { onClick, onKey }
        node.addEventListener('click', onClick, true)
        node.addEventListener('keydown', onKey, true)
      } catch {
        // the button keeps DSH's own behaviour when listeners cannot attach
      }
    }

    function hoverDetachCopyRoot(node) {
      const handler = node.__dshSshCopyHandler
      if (!handler) return
      try {
        node.removeEventListener('click', handler.onClick, true)
        node.removeEventListener('keydown', handler.onKey, true)
      } catch {
        // ignore
      }
      try {
        delete node.__dshSshCopyHandler
      } catch {
        // ignore
      }
    }

    // A lightweight toast next to the hover card. DSH's own `.status` node is
    // visually hidden and its visible "copied" state is React-owned, so pointing
    // at it from outside would either do nothing or fight reconciliation.
    let hoverToastNode = null

    function hoverCopyFeedback(root, messageKey) {
      try {
        if (typeof document === 'undefined' || !document.body) return
        if (hoverToastNode) {
          hoverToastNode.remove()
          hoverToastNode = null
        }
        const rect = root.getBoundingClientRect()
        const tip = document.createElement('div')
        tip.textContent = t(messageKey || 'row.copiedRemotePath')
        tip.setAttribute('role', 'status')
        tip.setAttribute('data-dsh-ssh-toast', 'copied-path')
        const below = rect.top < 40
        const viewport = typeof window !== 'undefined' && window.innerWidth ? window.innerWidth : 0
        const left = Math.max(8, Math.round(rect.left))
        tip.style.cssText = [
          'position:fixed',
          `left:${viewport ? Math.min(left, viewport - 140) : left}px`,
          `top:${Math.round(below ? rect.bottom + 6 : rect.top - 6)}px`,
          below ? '' : 'transform:translateY(-100%)',
          'z-index:2147483000',
          'pointer-events:none',
          'padding:4px 8px',
          'border-radius:var(--dsw-radius-lg)',
          'background:var(--dsw-alias-hovercard-bg)',
          'color:var(--dsw-alias-hovercard-label-primary)',
          'font-size:12px',
          'line-height:16px',
          'white-space:nowrap'
        ].filter(Boolean).join(';')
        document.body.appendChild(tip)
        hoverToastNode = tip
        setTimeout(() => {
          if (hoverToastNode !== tip) return
          try {
            tip.remove()
          } catch {
            // cosmetic only
          }
          hoverToastNode = null
        }, 1400)
      } catch {
        // cosmetic only
      }
    }

    function hoverWriteClipboardFallback(value) {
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

    function hoverWriteClipboard(text) {
      const value = String(text == null ? '' : text)
      if (!value) return Promise.resolve(false)
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          return navigator.clipboard.writeText(value).then(
            () => true,
            () => hoverWriteClipboardFallback(value)
          )
        }
      } catch {
        // fall through to the DOM copy path
      }
      return Promise.resolve(hoverWriteClipboardFallback(value))
    }

    // CSS-module locals keep the source names (`hoverPath` / `pathSuffix`), so
    // matching the substring survives the build's hash and any prefix style.
    // The attribute selectors keep the per-node pass cheap; the text/suffix
    // classes are the two DSH-owned surfaces that render the anchor path.
    const HOVER_ELEMENT_SELECTOR = '[class*="hoverPath"], [class*="pathSuffix"], [aria-label*="anchors" i], [title*="anchors" i]'
    const HOVER_ATTRS = ['aria-label', 'title']

    // ---- C1: /overview 版本缓存 + mutation 预筛 ------------------------------
    // 重建一次匹配地图要按工作区各 new RegExp 若干条（POSIX anchorPath 每个 5
    // 条），审计实测 4/10/20 个工作区分别 0.31/0.60/1.12 ms；而观察的是整个
    // document.body（含 characterData），聊天流式输出每个 token 都会产生一批
    // 记录，所以地图按 rowMeta 版本缓存，只有数据真的换了才重建。失效有三道：
    // 82 的 subscribeRowMeta 每次 /overview 刷新都通知（bump generation）、
    // workspaces 数组引用变化、rowMeta.at 变化，防止上游就地改写时漏失效。
    let hoverMapsGeneration = 0
    const hoverMapsCache = { maps: null, rows: null, epoch: '', generation: -1 }

    function hoverRowMetaEpoch() {
      try {
        const meta = typeof rowMeta === 'undefined' ? null : rowMeta
        if (!meta) return ''
        const at = typeof meta.at === 'number' ? meta.at : 0
        const count = Array.isArray(meta.workspaces) ? meta.workspaces.length : 0
        return `${at}:${count}`
      } catch {
        return ''
      }
    }

    function hoverInvalidateMaps() {
      hoverMapsGeneration += 1
      hoverMapsCache.maps = null
      hoverMapsCache.rows = null
      hoverMapsCache.epoch = ''
    }

    function hoverCachedMaps() {
      const rows = hoverWorkspaceRows()
      const epoch = hoverRowMetaEpoch()
      const cache = hoverMapsCache
      if (cache.maps && cache.rows === rows && cache.epoch === epoch
        && cache.generation === hoverMapsGeneration) {
        return cache.maps
      }
      const maps = hoverPatchMaps()
      cache.maps = maps
      cache.rows = rows
      cache.epoch = epoch
      cache.generation = hoverMapsGeneration
      return maps
    }

    // 便宜预筛：attributes 只看本补丁打过的节点或值里带锚点标记的；characterData
    // 只看父节点是不是路径槽；childList 只看新增子树里是否真有路径候选。整批
    // 无关（绝大多数 DOM 变更）时根本不用拿地图，也不跑逐节点选择器（C1）。
    function hoverAttrMutationCandidate(target) {
      try {
        if (!target || target.nodeType !== 1) return false
        // React 把锚点写回 title/aria-label 的节点必须重处理，否则本地路径会
        // 在下一帧重新出现。
        if (target.__dshSshHoverAttrs && Object.keys(target.__dshSshHoverAttrs).length > 0) return true
        if (target.__dshSshHoverPending) return true
        return hoverLooksLikeAnchor(target.getAttribute('aria-label') || '')
          || hoverLooksLikeAnchor(target.getAttribute('title') || '')
      } catch {
        return false
      }
    }

    function hoverSubtreeCandidate(root) {
      if (!root || root.nodeType !== 1) return false
      try {
        if (typeof root.matches === 'function' && root.matches(HOVER_ELEMENT_SELECTOR)) return true
        return typeof root.querySelector === 'function' && root.querySelector(HOVER_ELEMENT_SELECTOR) !== null
      } catch {
        return false
      }
    }

    function hoverMutationCandidates(records) {
      const candidates = []
      for (const record of records) {
        if (!record) continue
        if (record.type === 'attributes') {
          if (hoverAttrMutationCandidate(record.target)) candidates.push(record)
          continue
        }
        if (record.type === 'characterData') {
          const parent = record.target && record.target.nodeType === 3 ? record.target.parentElement : null
          if (parent && hoverTextMutationTarget(parent)) candidates.push(record)
          continue
        }
        for (const node of record.addedNodes || []) {
          const hit = node && node.nodeType === 1
            ? hoverSubtreeCandidate(node)
            : Boolean(node && node.nodeType === 3 && node.parentElement && hoverTextMutationTarget(node.parentElement))
          if (hit) {
            candidates.push(record)
            break
          }
        }
      }
      return candidates
    }

    // 安装时的全文档扫描：没有远程行时整页不可能出现本插件锚点，直接跳过这次
    // 4 属性选择器扫描（启动尖峰）；有行时推迟到下一帧，不和首屏渲染抢同一帧。
    let hoverInitialScanFrame = 0

    function hoverInitialScan() {
      hoverInitialScanFrame = 0
      const state = hoverPatchState
      if (!state.installed || !state.active) return
      if (typeof document === 'undefined' || !document.body) return
      try {
        hoverPatchSubtree(document.body, hoverCachedMaps())
      } catch {
        // 初始扫描尽力而为；后续 mutation 会继续补。
      }
    }

    function hoverPatchElement(node, maps) {
      if (!node || node.nodeType !== 1) return
      try {
        if (typeof node.matches === 'function' && node.matches('[class*="hoverPath"]')) {
          hoverPatchTextNode(node, maps, false)
        } else if (typeof node.matches === 'function' && node.matches('[class*="pathSuffix"]')) {
          hoverPatchTextNode(node, maps, true)
        }
      } catch {
        // a node without matches() is simply not one of ours
      }
      for (const attr of HOVER_ATTRS) {
        try {
          const recorded = node.__dshSshHoverAttrs && node.__dshSshHoverAttrs[attr] != null
          const value = node.getAttribute(attr) || ''
          // `title`/`aria-label` always carry the whole path in DSH (the picker's
          // `title={path}` is the anchor, the card label is `"<copy>: <anchor>"`),
          // so the marker is the only safe signal here. Bare picker suffixes are
          // handled by the `.pathSuffix` text slot, where a local workspace can
          // never be confused with a remote one.
          if (recorded || hoverLooksLikeAnchor(value)) hoverPatchAttrNode(node, attr, maps)
        } catch {
          // ignore a detached/inert node
        }
      }
    }

    // Only the subtree DSH just added is visited: one querySelectorAll over the
    // added element, never a scan of the document.
    function hoverPatchSubtree(root, maps) {
      if (!root || root.nodeType !== 1) return
      hoverPatchElement(root, maps)
      let nodes = []
      try {
        nodes = Array.from(root.querySelectorAll(HOVER_ELEMENT_SELECTOR))
      } catch {
        nodes = []
      }
      for (const node of nodes) hoverPatchElement(node, maps)
    }

    // A text-node mutation is only ours when the node DSH reused is a path slot or
    // when the parent already carries a patched path attribute; every other
    // characterData record on the page is unrelated noise.
    function hoverTextMutationTarget(node) {
      try {
        if (!node || node.nodeType !== 1) return false
        if (node.__dshSshHoverAttrs && Object.keys(node.__dshSshHoverAttrs).length > 0) return true
        return typeof node.matches === 'function' && node.matches('[class*="hoverPath"], [class*="pathSuffix"]')
      } catch {
        return false
      }
    }

    function hoverHandleMutations(records) {
      const state = hoverPatchState
      if (!state.installed || !state.active) return
      if (typeof document === 'undefined' || !document.body) return
      try {
        const version = hoverDshVersion()
        if (state.version && version && version !== state.version) {
          hoverDeactivatePatch('dsh-version-changed')
          return
        }
        if (!state.version && version) state.version = version
        // C1：先按记录做便宜预筛。绝大多数 DOM 变更（流式输出、行重渲染）与
        // 路径补丁无关，整批跳过时不重建地图、不跑逐节点选择器。
        const relevant = hoverMutationCandidates(records)
        if (!relevant.length) {
          state.errors = 0
          return
        }
        const maps = hoverCachedMaps()
        for (const record of relevant) {
          if (record.type === 'attributes') {
            hoverPatchElement(record.target, maps)
            continue
          }
          if (record.type === 'characterData') {
            // React reuses an existing text node and only writes nodeValue: the
            // path slot must be re-patched in this same callback, or the anchor
            // is on screen for a frame.
            const parent = record.target && record.target.nodeType === 3 ? record.target.parentElement : null
            if (parent && hoverTextMutationTarget(parent)) hoverPatchElement(parent, maps)
            continue
          }
          const added = record.addedNodes || []
          for (const node of added) {
            if (node.nodeType === 1) hoverPatchSubtree(node, maps)
            else if (node.nodeType === 3 && node.parentElement) hoverPatchElement(node.parentElement, maps)
          }
        }
        state.errors = 0
      } catch {
        state.errors += 1
        if (state.errors >= 3) hoverDeactivatePatch('patch-error')
      }
    }

    // Stops the patch and takes every mark off the DOM. Masked placeholders are
    // restored to their raw value; text already rewritten to the real remote
    // path stays until the host re-renders the node (the next hover/render shows
    // the anchor again), which is exactly the pre-patch behaviour.
    function hoverDeactivatePatch(reason, silent) {
      const state = hoverPatchState
      if (!state.active && !state.installed) return
      state.active = false
      state.installed = false
      try {
        if (state.observer) state.observer.disconnect()
      } catch {
        // ignore
      }
      state.observer = null
      // 还没跑的那次初始全文档扫描必须取消；它会在卸载后写已分离的行。
      try {
        if (hoverInitialScanFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(hoverInitialScanFrame)
      } catch {
        // ignore
      }
      hoverInitialScanFrame = 0
      hoverInvalidateMaps()
      try {
        if (state.retryTimer) clearTimeout(state.retryTimer)
      } catch {
        // ignore
      }
      state.retryTimer = null
      state.retryAttempts = 0
      state.retryDelay = HOVER_RETRY_BASE_MS
      state.gaveUpLogged = false
      state.retrying = false
      // Terminal-tab open retries outlive the click that started them; a chain
      // still waiting here must not reopen a tab after the patch is gone.
      try {
        for (const handle of [...state.terminalTimers]) clearTimeout(handle)
      } catch {
        // ignore
      }
      state.terminalTimers.clear()
      try {
        if (typeof state.unsubscribeMeta === 'function') state.unsubscribeMeta()
      } catch {
        // ignore
      }
      state.unsubscribeMeta = null
      try {
        if (state.onVisibility) document.removeEventListener('visibilitychange', state.onVisibility)
      } catch {
        // ignore
      }
      state.onVisibility = null
      // Restore every placeholder to the value it masked before the patch goes
      // away; a page that keeps running after a disposal must not be left with
      // `…` in place of a real path.
      try {
        for (const node of [...state.masked]) {
          const pending = node.__dshSshHoverPending
          try {
            if (pending?.text) node.textContent = pending.text.raw
            if (pending?.attrs) {
              for (const [attr, entry] of Object.entries(pending.attrs)) node.setAttribute(attr, entry.raw)
            }
            delete node.__dshSshHoverPending
            node.removeAttribute(HOVER_MASK_ATTR)
          } catch {
            // a node React already detached needs no restore
          }
        }
      } catch {
        // ignore
      }
      state.masked.clear()
      try {
        if (typeof document !== 'undefined') {
          for (const node of document.querySelectorAll('[' + HOVER_PATCH_ATTR + ']')) {
            try {
              hoverDetachCopyRoot(node)
              delete node.__dshSshHoverText
              delete node.__dshSshHoverAttrs
              delete node.__dshSshCopyPath
              delete node.__dshSshCopyPending
              node.removeAttribute(HOVER_PATCH_ATTR)
              node.removeAttribute(HOVER_MASK_ATTR)
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // ignore
      }
      try {
        if (hoverToastNode) hoverToastNode.remove()
      } catch {
        // ignore
      }
      hoverToastNode = null
      if (silent !== true) console.info(`[dsh-ssh-remote] hover path patch inactive (${reason || 'unknown'})`)
    }

    function stopHoverPathPatch() {
      hoverDeactivatePatch('uninstalled', true)
    }

    // Installed from 86's installRemoteRowDecorator so 90-apply keeps owning the
    // lifecycle; returns the disposer that 86's disposer calls.
    function installHoverPathPatch() {
      const state = hoverPatchState
      if (typeof document === 'undefined' || !document.body) return () => {}
      if (state.installed) return stopHoverPathPatch
      state.installed = true
      state.active = true
      state.errors = 0
      state.retryAttempts = 0
      state.retryDelay = HOVER_RETRY_BASE_MS
      state.gaveUpLogged = false
      state.version = hoverDshVersion()
      state.onVisibility = () => {
        if (typeof document === 'undefined' || document.hidden) return
        // A tab restored from the background re-arms the retry queue and asks
        // for a fresh /overview: this is the "retry after the map changed" path.
        state.retryAttempts = 0
        state.retryDelay = HOVER_RETRY_BASE_MS
        hoverRetryPending()
        hoverRefreshMetaSoon()
      }
      try {
        document.addEventListener('visibilitychange', state.onVisibility)
      } catch {
        // a document without listeners is not a reason to fail decoration
      }
      // 82 owns the /overview cache; every refresh is the moment a masked anchor
      // can become resolvable, so no polling scan is needed for that case. It is
      // also the only cache-invalidation source of the maps (spec S.3: a stale
      // map would leave the anchor path on screen, so this must run first).
      try {
        if (typeof subscribeRowMeta === 'function') {
          state.unsubscribeMeta = subscribeRowMeta(() => {
            hoverInvalidateMaps()
            state.retryAttempts = 0
            state.retryDelay = HOVER_RETRY_BASE_MS
            state.gaveUpLogged = false
            hoverRetryPending()
          })
        }
      } catch {
        state.unsubscribeMeta = null
      }
      try {
        state.observer = new MutationObserver((records) => hoverHandleMutations(records))
        // characterData is observed (old values are not requested) because React
        // can reuse a path text node and only rewrite nodeValue; the callback
        // above filters those records to path slots so the page adds no noise.
        // The callback patches synchronously, so the first frame after the
        // insert/rewrite is already the remote path (or the placeholder when the
        // map is not ready).
        state.observer.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['aria-label', 'title']
        })
      } catch {
        state.observer = null
      }
      // 新生命周期从干净缓存开始；/overview 可能在上一次卸载后换过。
      hoverInvalidateMaps()
      // One initial pass for cards that are already open when the patch installs.
      // 没有远程行时整页不可能有本插件锚点，跳过这次全文档 4 属性扫描；
      // 有行时推迟到下一帧，不和首屏渲染抢同一帧（C1）。
      if (hoverWorkspaceRows().length > 0) {
        if (typeof requestAnimationFrame === 'function') {
          hoverInitialScanFrame = requestAnimationFrame(hoverInitialScan)
        } else {
          hoverInitialScan()
        }
      }
      if (hoverWorkspaceRows().length === 0) hoverRefreshMetaSoon()
      return stopHoverPathPatch
    }

    // ---- row entries shared with 86 ----

    // Row menu / hover button: open the terminal tab rooted at the remote project
    // directory. 61 owns the tab (spec D.4) and exposes openRemoteTerminal(); the
    // sidebar-right fallback keeps the entry usable before that part lands.
    function hoverTerminalAddress(hostId, cwd) {
      return HOVER_TERMINAL_PREFIX + encodeURIComponent(String(hostId)) + '//' + encodeURIComponent(String(cwd))
    }

    function hoverTerminalInfo() {
      if (hoverPatchState.terminalInfoShown) return
      hoverPatchState.terminalInfoShown = true
      console.info('[dsh-ssh-remote] terminal tab is unavailable (61-terminal-tab not loaded or sidebarRight missing)')
    }

    function hoverTerminalFallback(hostId, cwd) {
      let right = null
      try {
        right = runtimeCtx?.get?.('sidebarRight') || null
      } catch {
        right = null
      }
      if (!right) {
        hoverTerminalInfo()
        return
      }
      const address = hoverTerminalAddress(hostId, cwd)
      let attempts = 0
      // Same settle window the files tab uses: the call needs an active session
      // in the pane, so retry briefly while the workspace navigation catches up.
      const show = () => {
        try {
          if (typeof right.openResource === 'function') {
            right.openResource(address, { kind: HOVER_TERMINAL_KIND })
            return
          }
          if (typeof right.openTab === 'function') {
            right.openTab(HOVER_TERMINAL_KIND, { params: { hostId: String(hostId), cwd: String(cwd), sessionId: '' } })
            return
          }
          hoverTerminalInfo()
        } catch {
          attempts += 1
          if (attempts >= 12) {
            hoverTerminalInfo()
            return
          }
          retry()
        }
      }
      // The pending handle is kept in hoverPatchState.terminalTimers, so the
      // patch disposer cancels a chain that is still waiting instead of letting
      // it keep firing after teardown (AGENTS §11). Same 12 x 120 ms window.
      const retry = () => {
        const state = hoverPatchState
        let handle = null
        handle = setTimeout(() => {
          state.terminalTimers.delete(handle)
          show()
        }, 120)
        state.terminalTimers.add(handle)
      }
      retry()
    }

    function openWorkspaceTerminal(workspace) {
      const hostId = String(workspace?.hostId || '')
      // S.2: the server's displayPath is the remote path to use; remotePath is
      // the same value for a project row and keeps an older payload working.
      const cwd = String(workspace?.displayPath || workspace?.remotePath || '').trim()
      if (!hostId || !cwd) {
        hoverTerminalInfo()
        return false
      }
      try {
        if (typeof openRemoteTerminal === 'function') {
          openRemoteTerminal({ hostId, cwd, sessionId: '' })
          return true
        }
      } catch (error) {
        console.warn('[dsh-ssh-remote] opening the terminal tab failed', error)
      }
      hoverTerminalFallback(hostId, cwd)
      return true
    }

    // Row menu: copy the real remote path (the anchor path is an implementation
    // detail of this device). Same writer as the hover-card interception, with a
    // DOM fallback for when the clipboard API is unavailable.
    function copyWorkspaceRemotePath(workspace) {
      const path = String(workspace?.remotePath || '').trim() || String(workspace?.name || '').trim()
      if (!path) return Promise.resolve(false)
      return hoverWriteClipboard(path)
    }