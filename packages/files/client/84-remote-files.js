// part: 84-remote-files -- remote files tab + preview + local editor bridge (84 verbatim, minus one duplicate let)
// 远程文件 tab / 文件预览工具栏 / 本机编辑器桥接。逐字来自聚合
// lib/client/84-remote-files.js，**唯一改动**：删掉源文件 L13 的
// `let remoteFilesTabReady = false` —— 这个模块级变量已由 00-header.js 声明，
// 同一 factory 里重复 `let` 会整包 SyntaxError（S4 规格 §0 的唯一撞名）。
// 其余每一行（含顶部 Object.assign(DICT.zh/en, ...) 全部 key）原样保留。
// 依赖 15/25 的原子与 formatter、20 的 api 别名、45 的路径辅助、50 的 pollFailure。
// ---- verbatim copy below ----
    // ── remote files panel ─────────────────────────────────────────────────
    // 查看文件 opens the project's file tree. A DSH files tab reads the
    // native workspace directory, which for a remote project is only the local
    // anchor, so the plugin ships its own tab type over SFTP.
    const REMOTE_FILES_KIND = 'ssh-remote-files'
    const REMOTE_FILES_ID = 'dsh-ssh-remote-files'
    const REMOTE_FILE_KIND = 'ssh-remote-file'
    const REMOTE_FILE_ID = 'dsh-ssh-remote-file'
    const REMOTE_FILE_LIMIT = 256 * 1024
    const REMOTE_EDIT_MAX_BYTES = 10 * 1024 * 1024
    const REMOTE_EDIT_POLL_MS = 2000
    // C2: a folder shows at most this many entries; the rest are reachable through
    // one "show more" row that appends another page. A 10,000-entry folder must
    // never mount 10,000 buttons.
    const REMOTE_TREE_PAGE_SIZE = 500

    Object.assign(DICT.zh, {
      'files.reload': '重新加载',
      'files.download': '下载',
      'files.emptyFile': '空文件',
      'files.showMore': '显示更多（还有 {count} 项）',
      'files.directory': '这是一个目录，不能预览',
      'files.unavailable': '远程文件暂不可用，请稍后再试',
      'editor.open': '用本机编辑器打开',
      'editor.openShort': '本机编辑',
      'editor.editing': '编辑中',
      'editor.save': '保存到远端',
      'editor.overwriteRemote': '覆盖远端',
      'editor.discardLocal': '放弃本地',
      'editor.retry': '重试',
      'editor.stop': '停止编辑',
      'editor.stopConfirmTitle': '停止编辑？',
      'editor.stopConfirmBody': '本地还有没处理完的改动（保存失败或远端冲突）。停止后本机临时文件会被清理，这些改动会丢失。',
      'editor.stopConfirmKeep': '继续编辑',
      'editor.stopConfirmStop': '停止并丢弃',
      'editor.localEditorFallback': '本机编辑器',
      'editor.sshOnly': '只有 SSH 设备支持用本机编辑器打开',
      'editor.tipTooLarge': '文件超过 10 MB，只能下载',
      'editor.tipBinary': '二进制文件只能下载',
      'editor.state.clean': '已同步',
      'editor.state.saved': '已保存',
      'editor.state.conflict': '远端已变化，未覆盖',
      'editor.state.error': '同步失败：{message}',
      'editor.state.unknown': '保存结果未知',
      'editor.state.notExecuted': '保存未执行，远端没有改动',
      'editor.unknownDetail': '远端可能已经写入，但没能确认。先在远端核对文件，再决定是否覆盖。',
      'editor.recheck': '重新核对',
      'editor.unavailable': '本机编辑器不可用',
      'editor.conflictNote': '覆盖会丢掉远端的新改动；放弃本地会重新拉取远端内容。',
      'editor.localLabel': '本地',
      'editor.remoteLabel': '远端',
      'editor.openDir': '打开目录',
      'editor.openSettings': '设置本机编辑器',
      'editor.settingsTitle': '本机编辑器',
      'editor.settingsSubtitle': '本机临时文件一改就同步回远端；远端变了会停下来让你选。',
      'editor.settingsLabel': '可执行文件路径',
      'editor.settingsPlaceholder': 'code 或 C:\\Program Files\\...\\cursor.exe',
      'editor.settingsHint': '填可执行文件路径，例如 code 或 C:\\Program Files\\...\\cursor.exe；留空自动检测。',
      'editor.notice.opened': '已用 {name} 打开，改动会自动同步到远端',
      'editor.notice.closed': '已停止同步，本地临时文件已清理',
      'editor.notice.stopped': '已停止编辑',
      'editor.notice.discarded': '已放弃本地修改，重新拉取远端文件',
      'editor.diffToggle': '查看远端改动',
      'editor.diffHide': '收起改动',
      'editor.diffHint': '对比的是「你打开时」和「远端现在」：绿色是远端新增的行，红色是远端删掉的行。',
      'editor.diffLines': '你打开时 {before} 行 · 远端现在 {after} 行',
      'editor.diffLoading': '正在读取远端改动…',
      'editor.diffFailed': '读取远端改动失败，稍后再试一次',
      'editor.diffEmpty': '远端和你打开时一模一样，没有行级差异',
      'editor.diffTruncated': '改动较多，只显示前 {count} 处',
      'editor.diffTooLarge': '文件太大，无法展示行级差异',
      'editor.diffBinary': '二进制文件，无法展示行级差异',
      'editor.diffUnavailable': '暂时拿不到差异'
    })
    Object.assign(DICT.en, {
      'files.reload': 'Reload',
      'files.download': 'Download',
      'files.emptyFile': 'Empty file',
      'files.showMore': 'Show more ({count} remaining)',
      'files.directory': 'This is a directory; it cannot be previewed',
      'files.unavailable': 'Remote files are unavailable right now; try again in a moment.',
      'editor.open': 'Open in local editor',
      'editor.openShort': 'Local',
      'editor.editing': 'Editing',
      'editor.save': 'Save to remote',
      'editor.overwriteRemote': 'Overwrite remote',
      'editor.discardLocal': 'Discard local',
      'editor.retry': 'Retry',
      'editor.stop': 'Stop editing',
      'editor.stopConfirmTitle': 'Stop editing?',
      'editor.stopConfirmBody': 'Local changes are still unresolved (a failed save or a remote conflict). Stopping deletes the local temp copy, so those changes are lost.',
      'editor.stopConfirmKeep': 'Keep editing',
      'editor.stopConfirmStop': 'Stop and discard',
      'editor.localEditorFallback': 'Local editor',
      'editor.sshOnly': 'Only SSH devices support the local editor',
      'editor.tipTooLarge': 'File is over 10 MB; download only',
      'editor.tipBinary': 'Binary files can only be downloaded',
      'editor.state.clean': 'Synced',
      'editor.state.saved': 'Saved',
      'editor.state.conflict': 'Remote changed; not overwritten',
      'editor.state.error': 'Sync failed: {message}',
      'editor.state.unknown': 'Save result unknown',
      'editor.state.notExecuted': 'Save did not run; the remote is unchanged',
      'editor.unknownDetail': 'The remote file may already have been written, but the result could not be confirmed. Check the remote file before overwriting.',
      'editor.recheck': 'Check again',
      'editor.unavailable': 'Local editor unavailable',
      'editor.conflictNote': 'Overwriting discards the remote changes; discarding local reloads the remote file.',
      'editor.localLabel': 'Local',
      'editor.remoteLabel': 'Remote',
      'editor.openDir': 'Open folder',
      'editor.openSettings': 'Set local editor',
      'editor.settingsTitle': 'Local editor',
      'editor.settingsSubtitle': 'The local temp copy syncs back whenever it changes; if the remote changes first, syncing stops and asks you.',
      'editor.settingsLabel': 'Executable path',
      'editor.settingsPlaceholder': 'code or C:\\Program Files\\...\\cursor.exe',
      'editor.settingsHint': 'Enter the executable path, such as code or C:\\Program Files\\...\\cursor.exe; leave empty to auto-detect.',
      'editor.notice.opened': 'Opened in {name}; changes sync back automatically',
      'editor.notice.closed': 'Stopped syncing; local temp files cleaned up',
      'editor.notice.stopped': 'Stopped editing',
      'editor.notice.discarded': 'Local changes discarded; the remote file was downloaded again',
      'editor.diffToggle': 'View remote changes',
      'editor.diffHide': 'Hide changes',
      'editor.diffHint': 'This compares the version you opened with the remote now: green lines were added on the remote, red lines were removed on the remote.',
      'editor.diffLines': '{before} lines when you opened · {after} lines on the remote now',
      'editor.diffLoading': 'Loading the remote changes…',
      'editor.diffFailed': 'Could not load the remote changes; try again in a moment',
      'editor.diffEmpty': 'The remote is identical to the version you opened; no line-level changes',
      'editor.diffTruncated': 'Many changes; only the first {count} are shown',
      'editor.diffTooLarge': 'File too large to show a line-level diff',
      'editor.diffBinary': 'Binary file; no line-level diff',
      'editor.diffUnavailable': 'The diff is unavailable right now'
    })

    // Tab params are memory-only: a reopened app restores a tab from its
    // contentId. Coordinates therefore live in the address, not in params.
    const REMOTE_FILES_PREFIX = 'dsh-resource://ssh-files/'
    const REMOTE_FILE_PREFIX = 'dsh-resource://ssh-file/'

    function remoteFilesAddress(hostId, path) {
      return `${REMOTE_FILES_PREFIX}${encodeURIComponent(hostId)}/${encodeURIComponent(path)}`
    }

    function remoteFileAddress(hostId, path) {
      return `${REMOTE_FILE_PREFIX}${encodeURIComponent(hostId)}/${encodeURIComponent(path)}`
    }

    function parseRemoteAddress(address, prefix) {
      const text = String(address || '')
      if (!text.startsWith(prefix)) return null
      const rest = text.slice(prefix.length)
      const cut = rest.indexOf('/')
      if (cut < 0) return null
      try {
        const hostId = decodeURIComponent(rest.slice(0, cut))
        const path = decodeURIComponent(rest.slice(cut + 1))
        return hostId && path ? { hostId, path } : null
      } catch {
        return null
      }
    }

    function tabAddress(props) {
      try {
        const info = props?.useTabInfo?.()
        return String(info?.tab?.contentId || info?.tab?.navigation?.address || '')
      } catch {
        return ''
      }
    }

    function remotePathBase(path) {
      const parts = String(path || '').split('/').filter(Boolean)
      return parts.pop() || String(path || '')
    }

    function remoteParentDir(path) {
      const parts = String(path || '').split('/')
      parts.pop()
      return parts.join('/') || '/'
    }

    /** Reveal the file's remote folder in the sidebar tree tab (conflict bar). */
    function openRemoteDirectory(hostId, filePath) {
      if (!hostId) return
      const dir = remoteParentDir(filePath)
      try {
        const right = runtimeCtx?.get?.('sidebarRight')
        if (!right) return
        if (typeof right.openResource === 'function') {
          right.openResource(remoteFilesAddress(hostId, dir), { kind: REMOTE_FILES_KIND })
        } else {
          right.openTab?.(REMOTE_FILES_KIND, { params: { hostId, path: dir } })
        }
      } catch {
        // revealing the folder is a convenience; it must never block the bar
      }
    }

    // ── local editor session helpers ───────────────────────────────────────
    // One edit session per preview tab. The map lets the sidebar close handler
    // stop a session even though the tab component is already unmounting, and
    // the handler registration is lazy so a host without sidebarRight still
    // degrades to the component's own cleanup effect.
    const activeFileEdits = new Map()
    let filesCloseHandlerReady = false
    const FILE_EDIT_NOTICE_MS = 4000

    function fileClock(iso) {
      const time = Date.parse(String(iso || ''))
      if (!Number.isFinite(time)) return ''
      const date = new Date(time)
      const pad = (part) => String(part).padStart(2, '0')
      return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    function shortSha(value) {
      const text = String(value || '')
      return text ? text.slice(0, 8) : '—'
    }

    // i18n-02: 12-i18n-lang.js 的 isEnglishUi() 与 t() 同源，是唯一语言来源；
    // 拆分包没有 12 号分片时退回文档语言（旧行为）。
    function filesUiIsEnglish() {
      if (typeof isEnglishUi === 'function') {
        try {
          return isEnglishUi() === true
        } catch {
          // fall through to the document
        }
      }
      try {
        return typeof document !== 'undefined' &&
          String((document.documentElement && document.documentElement.lang) || '').toLowerCase().startsWith('en')
      } catch {
        return false
      }
    }

    /** Catalog hints travel bilingual; pick the one matching the UI language. */
    function localizedHint(source) {
      return filesUiIsEnglish()
        ? String(source?.hintEn || source?.hint || '')
        : String(source?.hint || source?.hintEn || '')
    }

    /** Failure text for the file actions; never show a bare server message. */
    function fileFailureText(failure) {
      const code = String(failure?.code || '')
      if (code === 'editor-unavailable') return t('editor.unavailable')
      if (code === 'file-binary') return t('files.binary')
      if (code === 'file-too-large') return t('editor.tipTooLarge')
      return failure?.message || t('common.unknownError')
    }

    /**
     * PERF-03: the preview answer already stats the remote file before reading it,
     * so the toolbar's size/mtime come from that same answer instead of a second
     * `/files/stat` round trip. `size` is the full remote size when the Host knows
     * it (SSH attrs.size); for a truncated WSL/Docker prefix the byte count is only
     * the capped prefix, so an unknown size stays unknown instead of pretending the
     * prefix is the file. `mode` was never read by this pane.
     */
    function previewToolbarStat(data) {
      const source = data || {}
      const hasSize = source.size !== null && source.size !== undefined && source.size !== ''
      const rawSize = hasSize ? Number(source.size) : NaN
      let size = Number.isFinite(rawSize) ? rawSize : null
      if (size === null && source.truncated !== true) {
        const hasBytes = source.bytes !== null && source.bytes !== undefined && source.bytes !== ''
        const readBytes = hasBytes ? Number(source.bytes) : NaN
        if (Number.isFinite(readBytes) && readBytes >= 0) size = readBytes
      }
      const mtime = typeof source.mtime === 'string' && source.mtime ? source.mtime : ''
      return { size, mtime }
    }

    /**
     * UI-A11Y-08: stopping an edit session deletes the local temp copy. A clean
     * session stops in one click; a conflicted or failed one asks first, because
     * that is exactly the state where an unresolved local change can still exist.
     */
    function editorStopNeedsConfirm(status) {
      const state = String((status && status.state) || '')
      return state === 'conflict' || state === 'error'
    }

    // Every timer in this part goes through this set so a pagehide/unload can
    // cancel them; §11 asks for a disposer on each new timer.
    const filesTimers = new Set()
    let filesTimerDisposerReady = false

    function scheduleFilesTimer(run, ms) {
      const id = window.setTimeout(() => {
        filesTimers.delete(id)
        try {
          run()
        } catch {
          // a toast/retry callback must never break the file flow
        }
      }, ms)
      filesTimers.add(id)
      return id
    }

    function clearFilesTimers() {
      for (const id of filesTimers) {
        try {
          window.clearTimeout(id)
        } catch {
          // already fired
        }
      }
      filesTimers.clear()
    }

    function ensureFilesTimerDisposer() {
      if (filesTimerDisposerReady || typeof window === 'undefined') return
      filesTimerDisposerReady = true
      try {
        window.addEventListener('pagehide', clearFilesTimers, { once: true })
      } catch {
        // no window listener in this host; timers are short-lived anyway
      }
    }

    function showFilesNotice(text) {
      const message = String(text || '').trim()
      if (!message || typeof document === 'undefined') return
      ensureFilesTimerDisposer()
      try {
        const node = document.createElement('div')
        node.className = 'sshR-files-notice'
        node.setAttribute('role', 'status')
        node.textContent = message
        document.body.appendChild(node)
        scheduleFilesTimer(() => {
          try {
            node.remove()
          } catch {
            node.parentNode?.removeChild(node)
          }
        }, FILE_EDIT_NOTICE_MS)
      } catch {
        // a toast must never break the file flow
      }
    }

    function base64Bytes(text) {
      const binary = window.atob(String(text || ''))
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      return bytes
    }

    function saveBlobDownload(name, blob) {
      try {
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = String(name || 'download')
        link.style.display = 'none'
        document.body.appendChild(link)
        link.click()
        link.remove()
        ensureFilesTimerDisposer()
        scheduleFilesTimer(() => URL.revokeObjectURL(url), 1500)
        return true
      } catch {
        return false
      }
    }

    /**
     * Download through the route and save the bytes locally. Raw carriers answer
     * with the file body; the Desktop connection carrier answers JSON+base64,
     * so the content type decides how to read the response.
     */
    async function downloadRemoteFile(hostId, remotePath, fallbackName) {
      const query = `/ssh-remote/files/download?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(remotePath)}`
      let controller = null
      let timer = null
      if (typeof AbortController === 'function') {
        controller = new AbortController()
        // Generous ceiling: the JSON+base64 fallback carries up to 25 MB.
        timer = window.setTimeout(() => { try { controller.abort() } catch { /* already aborted */ } }, 120000)
      }
      try {
        const response = await fetch(apiPath(query), controller ? { signal: controller.signal } : undefined)
        const contentType = String(response.headers.get('content-type') || '')
        if (contentType.includes('application/json')) {
          const data = await response.json().catch(() => ({}))
          if (!response.ok || data.ok === false || typeof data.data !== 'string') {
            const failure = new Error(data.error || data.message || `HTTP ${response.status}`)
            failure.code = data.code || ''
            failure.hint = localizedHint(data)
            throw failure
          }
          const saved = saveBlobDownload(data.name || fallbackName, new Blob([base64Bytes(data.data)], { type: 'application/octet-stream' }))
          if (!saved) throw new Error(t('common.unknownError'))
          return Number(data.size) || 0
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const blob = await response.blob()
        if (!saveBlobDownload(fallbackName, blob)) throw new Error(t('common.unknownError'))
        return blob.size
      } catch (error) {
        if (error?.name === 'AbortError') throw new Error(t('api.timeout'))
        throw error
      } finally {
        if (timer) window.clearTimeout(timer)
      }
    }

    function ensureFilesCloseHandler() {
      if (filesCloseHandlerReady) return
      let right = null
      try {
        right = runtimeCtx?.get?.('sidebarRight')
      } catch {
        right = null
      }
      if (!right || typeof right.registerCloseHandler !== 'function') return
      try {
        // Closing the preview tab stops editing: the remote keeps the last
        // synced state and the local temp directory is swept.
        right.registerCloseHandler(REMOTE_FILE_KIND, (_sessionId, tab) => {
          const address = String(tab?.contentId || '')
          const editId = address ? activeFileEdits.get(address) : ''
          if (!editId) return
          activeFileEdits.delete(address)
          void api('POST', '/ssh-remote/files/stop-edit', { editId }).catch(() => {})
          showFilesNotice(t('editor.notice.closed'))
        })
        filesCloseHandlerReady = true
      } catch {
        // A handler for this kind already exists; the component unmount effect
        // still stops the session, only the notice is skipped.
      }
    }

    function RemoteFilesTitle() {
      return t('files.title')
    }

    function RemoteFileTitle(props) {
      const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILE_PREFIX)
      const base = coords ? coords.path.split('/').filter(Boolean).pop() : ''
      return base || t('files.previewTitle')
    }

    // ── remote tree rows (C2 + UI-A11Y-05 + PERF-06) ───────────────────────
    // The walk is a pure function of the loaded levels, the expanded set and the
    // per-folder page sizes, so the component can memoize it and a preview click
    // (`activePath`) never walks or caps the tree again. Each row is described by
    // data, not by an element: `remoteTreeRows` is unit-testable as-is.
    //
    // PERF-06: the Host now sends `relPath` (the entry name inside the listed
    // directory) next to the old absolute `path`. The client keeps only the
    // relative form (see `remoteListEntries`), so a 1000-entry folder holds 1000
    // short names instead of 1000 full paths; the absolute path is rebuilt from
    // the directory it belongs to whenever a row needs it. An old Host that only
    // sends `path`/`name` still works: the name is what is read, and a lone
    // absolute path is reduced to its last segment.
    function remoteEntryName(entry) {
      const item = entry || {}
      const relative = String(item.relPath || item.name || '')
      if (relative) return relative
      const absolute = String(item.path || '')
      if (!absolute) return ''
      return absolute.split(/[\\/]+/u).filter(Boolean).pop() || ''
    }

    // Join a directory and an entry name on either path flavour (POSIX or
    // Windows). No node:path in the browser; a name that is already absolute wins.
    function remoteJoinPath(dir, name) {
      const base = String(dir == null ? '' : dir)
      const tail = String(name == null ? '' : name)
      if (!tail) return base
      if (/^[/\\]/u.test(tail) || /^[A-Za-z]:[\\/]/u.test(tail)) return tail
      if (!base) return tail
      const trimmed = base === '/' ? '/' : base.replace(/[\\/]+$/u, '')
      const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/'
      return trimmed.endsWith(sep) ? trimmed + tail : trimmed + sep + tail
    }

    function remoteEntryPath(dir, entry) {
      return remoteJoinPath(dir, remoteEntryName(entry))
    }

    // Keep only what a tree row renders/navigates with. The absolute path from a
    // new Host is dropped here (rebuilt per row through remoteEntryPath), which is
    // the memory win: entries are retained for the whole tab session.
    function remoteListEntries(data, dirPath) {
      const source = Array.isArray(data && data.entries) ? data.entries : []
      return source
        .map((entry) => ({ name: remoteEntryName(entry), dir: entry && entry.dir === true }))
        .filter((entry) => Boolean(entry.name))
    }

    function remoteTreeRows(root, levels, expanded, limits) {
      const source = levels || {}
      const open = expanded instanceof Set ? expanded : new Set(Array.isArray(expanded) ? expanded : [])
      const pages = limits || {}
      const rows = []
      const pageOf = (path) => {
        const value = Number(pages[path])
        if (!Number.isFinite(value) || value < REMOTE_TREE_PAGE_SIZE) return REMOTE_TREE_PAGE_SIZE
        return Math.floor(value)
      }
      const walk = (path, depth) => {
        const level = source[path]
        if (!level || level.status === 'loading') {
          rows.push({ kind: 'loading', path, depth })
          return
        }
        if (level.status === 'failed') {
          rows.push({ kind: 'failed', path, depth, error: String(level.error || '') })
          return
        }
        const entries = Array.isArray(level.entries) ? level.entries : []
        if (entries.length === 0) {
          rows.push({ kind: 'empty', path, depth })
          return
        }
        const shown = entries.slice(0, pageOf(path))
        for (const entry of shown) {
          const entryPath = remoteEntryPath(path, entry)
          const isOpen = entry.dir === true && open.has(entryPath)
          rows.push({ kind: 'entry', entry, path: entryPath, depth, expanded: isOpen })
          if (isOpen) walk(entryPath, depth + 1)
        }
        if (entries.length > shown.length) {
          rows.push({ kind: 'more', path, depth, remaining: entries.length - shown.length })
        }
      }
      walk(String(root || ''), 0)
      return rows
    }

    /** Roving tabindex: exactly one actionable tree row is the Tab stop. */
    function remoteTreeTabStop(key, focusPath, firstActionable) {
      const target = String(focusPath || firstActionable || '')
      return target && String(key) === target ? 0 : -1
    }

    /** The arrow-key part of the tree keyboard model (Home/End/Up/Down). */
    function remoteTreeFocusIndex(key, current, count) {
      const size = Number(count)
      if (!Number.isFinite(size) || size <= 0) return -1
      const at = Number.isFinite(Number(current)) ? Math.max(0, Math.floor(Number(current))) : -1
      if (key === 'Home') return 0
      if (key === 'End') return size - 1
      if (key === 'ArrowDown') return at < 0 ? 0 : Math.min(size - 1, at + 1)
      if (key === 'ArrowUp') return at < 0 ? 0 : Math.max(0, at - 1)
      return -1
    }

    // Native `e7` row metrics: 30px tall, 12px radius, 16px glyphs and an
    // 18px-per-level indent. `active` is the file the preview tab is showing, so
    // the tree marks it with `aria-current` the way a native list does.
    //
    // The component is memoized through `RemoteFileRowMemo` below: the row object
    // comes from the memoized walk and is reused while its content is equal, so an
    // unchanged row (500 of them in a big folder) never rebuilds during polling or
    // preview clicks. Props are primitives plus callbacks the pane keeps stable.
    function RemoteFileRow(props) {
      const row = props.row || {}
      const entry = row.entry || {}
      const rowPath = String(row.path || '')
      const depth = Number(row.depth) || 0
      const active = props.active === true
      const tabStop = props.tabStop === true ? 0 : -1
      const style = { paddingLeft: `${8 + depth * 18}px` }
      const name = h('span', { className: 'dsh-ssh-files-name' }, entry.name)
      const icon = h('span', { className: 'dsh-ssh-files-icon' }, h(Icon, { name: entry.dir ? 'folder' : 'file', size: 16 }))
      if (entry.dir) {
        return h('button', {
          type: 'button',
          className: 'dsh-ssh-files-row',
          style,
          title: rowPath,
          role: 'treeitem',
          'aria-level': depth + 1,
          'aria-expanded': row.expanded ? 'true' : 'false',
          tabIndex: tabStop,
          onFocus: () => props.onFocus(rowPath),
          onClick: () => props.onToggle(rowPath)
        },
          h('span', { className: 'dsh-ssh-files-caret' }, h(Icon, { name: 'chevronRight', size: 16 })),
          icon,
          name
        )
      }
      return h('button', {
        type: 'button',
        className: 'dsh-ssh-files-row',
        style,
        title: rowPath,
        role: 'treeitem',
        'aria-level': depth + 1,
        'aria-current': active ? 'true' : undefined,
        tabIndex: tabStop,
        onFocus: () => props.onFocus(rowPath),
        onClick: () => props.onOpen(rowPath)
      },
        h('span', { className: 'dsh-ssh-files-caret' }),
        icon,
        name
      )
    }
    const REMOTE_FILE_ROW_MEMO = typeof React.memo === 'function' ? React.memo : function (component) { return component }
    const RemoteFileRowMemo = REMOTE_FILE_ROW_MEMO(RemoteFileRow)

    // The non-entry rows: loading / failed / empty notes and the "show more"
    // action. They are treeitems too, so the container's ARIA tree never holds
    // stray children; notes are aria-disabled and therefore skipped by the arrow
    // navigation, while "show more" is a real actionable item.
    function remoteTreeRowExtra(row, options) {
      const source = row || {}
      const depth = Number(source.depth) || 0
      const level = depth + 1
      if (source.kind === 'loading') {
        return h('p', {
          key: `loading:${source.path}`,
          className: 'dsh-ssh-files-note',
          role: 'treeitem',
          'aria-level': level,
          'aria-disabled': 'true'
        }, t('files.loading'))
      }
      if (source.kind === 'failed') {
        return h('div', {
          key: `failed:${source.path}`,
          className: 'dsh-ssh-files-failed',
          role: 'treeitem',
          'aria-level': level,
          'aria-disabled': 'true'
        },
          h('p', { className: 'dsh-ssh-files-note' }, `${t('files.failed')}: ${source.error || ''}`),
          h('button', { type: 'button', className: 'dsh-ssh-files-retry', onClick: () => options.onRetry(source.path) }, t('files.retry'))
        )
      }
      if (source.kind === 'empty') {
        return h('p', {
          key: `empty:${source.path}`,
          className: 'dsh-ssh-files-note',
          role: 'treeitem',
          'aria-level': level,
          'aria-disabled': 'true'
        }, t('files.empty'))
      }
      const moreKey = `more:${source.path}`
      return h('button', {
        type: 'button',
        key: moreKey,
        className: 'dsh-ssh-files-retry',
        // Same 18px-per-level indent as a row, so a nested folder's "show more"
        // does not read as a root-level action.
        style: { marginLeft: `${8 + depth * 18}px` },
        role: 'treeitem',
        'aria-level': level,
        tabIndex: remoteTreeTabStop(moreKey, options.focusPath, options.firstActionable),
        onFocus: () => options.onFocus(moreKey),
        onClick: () => options.onShowMore(source.path)
      }, t('files.showMore', { count: source.remaining }))
    }

    function RemoteFilesBody(props) {
      const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILES_PREFIX)
      const hostId = coords?.hostId || ''
      const root = coords?.path || ''
      const [levels, setLevels] = useState({})
      const [expanded, setExpanded] = useState(() => new Set(root ? [root] : []))
      // 0.6.0 W4b-2: the upload panel and the transfer queue live in this pane.
      // `remoteDir` for the panel is the folder this tab is listing; the queue's
      // empty state opens the same panel through `onOpenFiles`.
      const [uploadOpen, setUploadOpen] = useState(false)
      // C2: extra pages requested per folder ("show more") and the roving tree
      // focus. Neither belongs to a folder's data, so both are separate state.
      const [treeLimits, setTreeLimits] = useState({})
      const [focusPath, setFocusPath] = useState('')
      // The row the preview tab was opened from. It is local to this pane: the
      // preview lives in its own tab, so the tree marks what this pane last
      // opened rather than guessing at another tab's state.
      const [activePath, setActivePath] = useState('')
      const pending = useRef(new Set())
      // Paths already requested once. Toggling a loaded folder must not refetch
      // it, and keeping that decision in a ref makes `toggle` stable so the
      // memoized rows are not re-rendered by every parent render.
      const requested = useRef(new Set())

      const load = useCallback(async (path) => {
        if (!hostId || !path || pending.current.has(path)) return
        pending.current.add(path)
        requested.current.add(path)
        setLevels((prev) => ({
          ...prev,
          [path]: prev[path]?.entries ? { ...prev[path], status: 'ready' } : { status: 'loading' }
        }))
        try {
          const data = await api('GET', `/ssh-remote/remote/list?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}`)
          // PERF-06: keep the relative names only; the absolute path of a row is
          // rebuilt from its parent directory when the tree needs it.
          setLevels((prev) => ({ ...prev, [path]: { status: 'ready', entries: remoteListEntries(data, path) } }))
        } catch (error) {
          setLevels((prev) => ({ ...prev, [path]: { status: 'failed', error: error.message } }))
        } finally {
          pending.current.delete(path)
        }
      }, [hostId])

      useEffect(() => {
        if (root) void load(root)
      }, [root, load])

      const toggle = useCallback((path) => {
        setExpanded((prev) => {
          const next = new Set(prev)
          if (next.has(path)) next.delete(path)
          else next.add(path)
          return next
        })
        if (!requested.current.has(path)) void load(path)
      }, [load])

      const openFile = useCallback((path) => {
        if (!hostId) return
        setActivePath(path)
        try {
          const right = runtimeCtx?.get?.('sidebarRight')
          if (right && typeof right.openResource === 'function') {
            right.openResource(remoteFileAddress(hostId, path), { kind: REMOTE_FILE_KIND })
          } else {
            right?.openTab?.(REMOTE_FILE_KIND, { params: { hostId, path } })
          }
        } catch (error) {
          console.warn('[dsh-ssh-remote] file preview failed', error)
        }
      }, [hostId])

      const focusRow = useCallback((key) => {
        setFocusPath(String(key || ''))
      }, [])

      const showMore = useCallback((path) => {
        setTreeLimits((prev) => ({
          ...prev,
          [path]: (Number(prev[path]) || REMOTE_TREE_PAGE_SIZE) + REMOTE_TREE_PAGE_SIZE
        }))
      }, [])

      const retryLevel = useCallback((path) => {
        setLevels((prev) => {
          const next = { ...prev }
          delete next[path]
          return next
        })
        void load(path)
      }, [load])

      // C2: the walk runs once per levels/expanded/pages change. Opening a preview
      // only touches `activePath`, which is applied while building row props
      // below, so it never re-walks or re-caps the tree.
      const treeRows = useMemo(
        () => (hostId && root ? remoteTreeRows(root, levels, expanded, treeLimits) : []),
        [hostId, root, levels, expanded, treeLimits]
      )

      // C2: the row model (Tab stop + actionable keys) derives from the walk, and
      // the row elements additionally from the two render-only states. Memoizing
      // both means opening the upload panel or moving the preview highlight no
      // longer rebuilds every row element of a 500-row folder.
      const treeModel = useMemo(() => {
        let first = ''
        const actionable = new Set()
        for (const row of treeRows) {
          if (row.kind === 'entry') {
            actionable.add(row.path)
            if (!first) first = row.path
          } else if (row.kind === 'more') {
            const moreKey = `more:${row.path}`
            actionable.add(moreKey)
            if (!first) first = moreKey
          }
        }
        return { first, actionable }
      }, [treeRows])
      // UI-A11Y-05: roving tabindex. The Tab stop is the last focused row, or the
      // first actionable one when that row is gone (e.g. its folder collapsed).
      const tabTarget = focusPath && treeModel.actionable.has(focusPath) ? focusPath : treeModel.first
      const rows = useMemo(() => treeRows.map((row) => {
        if (row.kind === 'entry') {
          return h(RemoteFileRowMemo, {
            key: row.path,
            row,
            active: !row.entry.dir && row.path === activePath,
            tabStop: remoteTreeTabStop(row.path, tabTarget, treeModel.first) === 0,
            onFocus: focusRow,
            onToggle: toggle,
            onOpen: openFile
          })
        }
        return remoteTreeRowExtra(row, {
          focusPath: tabTarget,
          firstActionable: treeModel.first,
          onFocus: focusRow,
          onRetry: retryLevel,
          onShowMore: showMore
        })
      }), [treeRows, activePath, tabTarget, treeModel, focusRow, toggle, openFile, retryLevel, showMore])
      // The loading rows already carry role=treeitem; aria-busy on the tree tells a
      // screen reader the list itself is still arriving.
      const rootLevel = root ? levels[root] : null
      const treeBusy = Boolean(root) && (!rootLevel || rootLevel.status === 'loading')

      if (!hostId || !root) {
        return h('div', { className: 'dsh-ssh-files' },
          h('div', { className: 'dsh-ssh-files-tree' },
            h('p', { className: 'dsh-ssh-files-note', role: 'alert' }, t('files.failed'))
          )
        )
      }

      // Arrow keys move the roving focus; ArrowRight/ArrowLeft expand and collapse
      // a folder. A native <button> already opens a file on Enter/Space.
      const onTreeKeyDown = (event) => {
        const key = String((event && event.key) || '')
        const tree = event.currentTarget
        if (!tree || typeof tree.querySelectorAll !== 'function') return
        const items = []
        for (const node of tree.querySelectorAll('[role="treeitem"]')) {
          if (node.getAttribute('aria-disabled') !== 'true') items.push(node)
        }
        if (items.length === 0) return
        const target = event.target && typeof event.target.closest === 'function'
          ? event.target.closest('[role="treeitem"]')
          : null
        const current = items.indexOf(target)
        if (key === 'ArrowRight' || key === 'ArrowLeft') {
          const node = current >= 0 ? items[current] : null
          const expanded = node ? node.getAttribute('aria-expanded') : null
          if (node && key === 'ArrowRight' && expanded === 'false') {
            event.preventDefault()
            node.click()
            return
          }
          if (node && key === 'ArrowRight' && expanded === 'true') {
            // Already expanded: the standard tree move is into the first child,
            // i.e. the next row when it is one level deeper.
            const level = Number(node.getAttribute('aria-level')) || 1
            const child = items[current + 1]
            if (child && (Number(child.getAttribute('aria-level')) || 1) > level) {
              event.preventDefault()
              if (typeof child.focus === 'function') child.focus()
              return
            }
          }
          if (node && key === 'ArrowLeft' && expanded === 'true') {
            event.preventDefault()
            node.click()
            return
          }
          if (node && key === 'ArrowLeft') {
            const level = Number(node.getAttribute('aria-level')) || 1
            for (let index = current - 1; index >= 0; index -= 1) {
              if ((Number(items[index].getAttribute('aria-level')) || 1) < level) {
                event.preventDefault()
                items[index].focus()
                return
              }
            }
            return
          }
        }
        const next = remoteTreeFocusIndex(key, current, items.length)
        if (next < 0) return
        event.preventDefault()
        const node = items[next]
        if (node && typeof node.focus === 'function') node.focus()
      }
      // One action row above the tree (upload entry) and the transfer queue
      // under it. Neither touches the row rendering: `rows` is the walk's output,
      // already capped per folder.
      const actions = h('div', { className: 'sshR-files-actions' },
        h('button', {
          type: 'button',
          className: 'sshR-files-upload-btn',
          'data-testid': 'remote-files-upload',
          // Unreachable while the coordinates are valid (the guard above
          // returns early), but explicit so a future refactor cannot ship an
          // enabled button with no host or no target folder.
          disabled: !hostId || !root,
          onClick: () => setUploadOpen(true)
        },
          h(Icon, { name: 'chevronUp', size: 14 }),
          h('span', { className: 'sshR-files-upload-label' }, t('transfers.upload'))
        )
      )
      return h('div', { className: 'dsh-ssh-files', 'data-dsh-ssh-files': root },
        h('div', { className: 'dsh-ssh-files-tree' },
          actions,
          uploadOpen
            ? h(TransferUploadPanel, {
              hostId,
              remoteDir: root,
              onClose: () => setUploadOpen(false)
            })
            : null,
          // UI-A11Y-05: only the rows form a tree; the action row and the upload
          // panel above stay ordinary content. aria-busy announces the root level
          // that is still loading.
          h('div', {
            role: 'tree',
            'aria-label': t('files.title'),
            'aria-busy': treeBusy ? 'true' : undefined,
            onKeyDown: onTreeKeyDown
          }, rows)
        ),
        // Pinned outside the tree's scroll box: a transfer that is still running
        // must stay visible while the folder list scrolls.
        h('div', { className: 'dsh-ssh-files-queue' },
          h(TransferQueue, {
            hostId,
            onOpenFiles: () => setUploadOpen(true)
          })
        )
      )
    }

    // ── preview toolbar (E.1) ─────────────────────────────────────────────
    // 36px strip: path on the left, size+mtime in the middle, reload / download
    // / local-editor on the right. Narrow layouts keep the icons only via CSS.
    function RemoteFileToolbar(props) {
      const stat = props.stat
      const sizeText = stat && stat.size != null ? fmtBytes(stat.size) : '—'
      const mtime = stat?.mtime ? String(stat.mtime) : ''
      const mtimeText = mtime ? fmtRelative(mtime) : ''
      const mtimeTitle = mtime ? new Date(mtime).toLocaleString() : ''
      const showEditor = props.hostKind === 'ssh' || props.editing
      const editorLabel = props.editing ? t('editor.editing') : t('editor.openShort')
      const editorTitle = props.editing ? t('editor.editing') : (props.editBlock || t('editor.open'))
      const editorDisabled = props.busy || (!props.editing && Boolean(props.editBlock))
      return h('div', { className: 'sshR-files-toolbar' },
        h('div', { className: 'sshR-files-toolbar-path' },
          h('span', { className: 'sshR-files-toolbar-icon' }, h(Icon, { name: 'file', size: 14 })),
          h(PathLabel, { path: props.path, title: props.path, mono: true, copy: true, className: 'sshR-files-toolbar-name' })
        ),
        h('div', { className: 'sshR-files-toolbar-meta' },
          h('span', { className: 'sshR-files-toolbar-size' }, sizeText),
          mtimeText ? h('span', { className: 'sshR-files-toolbar-dot' }, '·') : null,
          mtimeText ? h('span', { className: 'sshR-files-toolbar-time', title: mtimeTitle || mtime }, mtimeText) : null
        ),
        h('div', { className: 'sshR-files-toolbar-actions' },
          h(Btn, {
            kind: 'ghost',
            size: 'sm',
            className: 'sshR-files-tool-btn',
            title: t('files.reload'),
            'aria-label': t('files.reload'),
            disabled: props.busy,
            onClick: props.onReload
          }, h(Icon, { name: 'rotate', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, t('files.reload'))),
          h(Btn, {
            kind: 'ghost',
            size: 'sm',
            className: 'sshR-files-tool-btn',
            title: t('files.download'),
            'aria-label': t('files.download'),
            disabled: props.busy,
            onClick: props.onDownload
          }, h(Icon, { name: 'box', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, t('files.download'))),
          showEditor
            ? h(Btn, {
                kind: props.editing ? 'primary' : 'ghost',
                size: 'sm',
                className: 'sshR-files-tool-btn',
                title: editorTitle,
                'aria-label': editorTitle,
                disabled: editorDisabled,
                onClick: props.onEdit
              }, h(Icon, { name: 'edit', size: 14 }), h('span', { className: 'sshR-files-tool-label' }, editorLabel))
            : null
        )
      )
    }

    function editStatusText(status) {
      const state = status?.state || 'clean'
      const outcome = String(status?.outcome || '')
      if (state === 'saved') return t('editor.state.saved')
      if (state === 'conflict') return t('editor.state.conflict')
      if (state === 'error') {
        if (outcome === 'unknown') return t('editor.state.unknown')
        if (outcome === 'not-executed') return t('editor.state.notExecuted')
        return t('editor.state.error', { message: status?.message || t('common.unknownError') })
      }
      return t('editor.state.clean')
    }

    // ── conflict diff (B-06 client half) ──────────────────────────────────
    // `GET /ssh-remote/files/conflict-diff` answers with a line-level diff in
    // the direction baseline → remote: `del` is a line the remote dropped,
    // `add` one it introduced, `ctx` is untouched context. Every string below
    // keeps that direction visible, otherwise the panel reads as "what I
    // changed", which is the opposite of what the user asked.
    //
    // An un-diffable session is a 200 with `available:false` and one of four
    // reasons; each reason maps to its own sentence, so a failed expand never
    // leaves an empty box or a button that looks dead. The request is only
    // issued from the expand click, carries nothing but `editId`, and the
    // fetched rows are dropped on collapse and on unmount (the card itself
    // unmounts the moment the session leaves the conflict state).
    const REMOTE_DIFF_MAX_ROWS = 400
    const REMOTE_DIFF_REASONS = {
      'not-in-conflict': 'editor.diffUnavailable',
      'too-large': 'editor.diffTooLarge',
      'binary': 'editor.diffBinary',
      'no-baseline': 'editor.diffUnavailable'
    }

    function conflictDiffNotice(reason) {
      const key = REMOTE_DIFF_REASONS[String(reason || '')]
      return t(key || 'editor.diffUnavailable')
    }

    /** A hunk's line number, or '' when that side has no line (add/del). */
    function conflictDiffLineNo(value) {
      return Number.isFinite(value) ? String(value) : ''
    }

    // Rendering only: no fetch, no timer, no listener. The DOM carries file
    // text and the two line numbers and nothing else -- no temp path, no
    // workspace anchor directory, no coordinate from the host.
    function RemoteFileConflictDiff({ data, state }) {
      const hunks = Array.isArray(data && data.hunks) ? data.hunks : []
      const shown = hunks.slice(0, REMOTE_DIFF_MAX_ROWS)
      // `truncated` is still a reserved false on the Host side; the row cap is
      // the client's own backstop, and either one shows the same notice.
      const truncated = Boolean(data && data.truncated === true) || hunks.length > shown.length
      const beforeLines = Number(data && data.baselineLines)
      const afterLines = Number(data && data.remoteLines)
      const lines = Number.isFinite(beforeLines) && Number.isFinite(afterLines)
        ? h('div', { className: 'sshR-files-diff-hint' },
            t('editor.diffLines', { before: beforeLines, after: afterLines }))
        : null
      let body = null
      if (state === 'loading') {
        body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffLoading'))
      } else if (state === 'failed') {
        body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffFailed'))
      } else if (!data || data.available !== true) {
        body = h('div', { className: 'sshR-files-diff-note' }, conflictDiffNotice(data && data.reason))
      } else if (shown.length === 0) {
        // available:true with no hunks is the honest "identical" answer: the
        // two copies differ only in something that is not a line (CRLF, a
        // trailing newline). It is not an error and must not read like one.
        body = h('div', { className: 'sshR-files-diff-note' }, t('editor.diffEmpty'))
      } else {
        body = h('div', { className: 'sshR-files-diff-hunks' },
          shown.map((hunk, index) => h('div', {
            key: index,
            className: 'sshR-files-diff-row',
            'data-op': String((hunk && hunk.op) || 'ctx')
          },
            h('span', { className: 'sshR-files-diff-no' }, conflictDiffLineNo(hunk && hunk.before)),
            h('span', { className: 'sshR-files-diff-no' }, conflictDiffLineNo(hunk && hunk.after)),
            h('span', { className: 'sshR-files-diff-text' }, String((hunk && hunk.text) || ''))
          ))
        )
      }
      return h('div', { className: 'sshR-files-diff' },
        h('div', { className: 'sshR-files-diff-hint' }, t('editor.diffHint')),
        lines,
        truncated
          ? h('div', { className: 'sshR-files-diff-hint' }, t('editor.diffTruncated', { count: shown.length }))
          : null,
        body
      )
    }

    function RemoteFileConflictSummary({ edit, conflict, onOpenDir }) {
      // Hooks come before the guard so the order stays stable even if the card
      // is ever mounted without conflict details; the card itself only mounts
      // while the session is in the conflict state.
      const [diffOpen, setDiffOpen] = useState(false)
      const [diff, setDiff] = useState(null)
      const [diffState, setDiffState] = useState('idle')
      const mountedRef = useRef(true)
      useEffect(() => {
        mountedRef.current = true
        return () => { mountedRef.current = false }
      }, [])
      if (!conflict) return null
      const localSize = Number(conflict.localSize)
      const remoteSize = Number(conflict.remoteSize)
      const remoteTime = Number(conflict.remoteMtimeMs)

      // The one click that ever touches the network: expand asks, collapse
      // only forgets. No polling and no listener: the conflict is a frozen
      // snapshot until the user picks an action above.
      const toggleDiff = async () => {
        if (diffOpen) {
          setDiffOpen(false)
          setDiff(null)
          setDiffState('idle')
          return
        }
        setDiffOpen(true)
        setDiff(null)
        const editId = String((edit && edit.editId) || '')
        if (!editId) {
          setDiffState('failed')
          return
        }
        setDiffState('loading')
        try {
          const data = await api('GET', `/ssh-remote/files/conflict-diff?editId=${encodeURIComponent(editId)}`)
          if (!mountedRef.current) return
          setDiff(data || null)
          setDiffState('ready')
        } catch {
          if (!mountedRef.current) return
          setDiff(null)
          setDiffState('failed')
        }
      }

      return h('div', { className: 'sshR-files-conflict' },
        h('div', { className: 'sshR-files-conflict-row' },
          h('span', { className: 'sshR-files-conflict-label' }, t('editor.localLabel')),
          h('span', { className: 'sshR-files-conflict-value' },
            `${remotePathBase(edit.localName || '')} · ${Number.isFinite(localSize) ? fmtBytes(localSize) : '—'} · ${shortSha(conflict.localSha256)}`)
        ),
        h('div', { className: 'sshR-files-conflict-row' },
          h('span', { className: 'sshR-files-conflict-label' }, t('editor.remoteLabel')),
          h('span', {
            className: 'sshR-files-conflict-value',
            title: Number.isFinite(remoteTime) && remoteTime > 0 ? new Date(remoteTime).toLocaleString() : ''
          }, `${Number.isFinite(remoteSize) ? fmtBytes(remoteSize) : '—'} · ${shortSha(conflict.remoteSha256)}`)
        ),
        h('div', { className: 'sshR-files-conflict-row' },
          h('span', { className: 'sshR-files-editbar-text' }, t('editor.conflictNote'))
        ),
        // A plain <button> (same precedent as the transfer retry row): the
        // shell button wrapper does not forward `data-testid`, and the compact
        // look is the existing `.sshR-files-tool-btn` declaration, so no second
        // visual is invented here.
        h('div', { className: 'sshR-files-conflict-actions' },
          h('button', {
            type: 'button',
            className: 'sshR-files-tool-btn sshR-files-diff-toggle',
            'data-testid': 'file-conflict-diff-toggle',
            'aria-expanded': diffOpen ? 'true' : 'false',
            title: diffOpen ? t('editor.diffHide') : t('editor.diffToggle'),
            onClick: () => { void toggleDiff() }
          }, diffOpen ? t('editor.diffHide') : t('editor.diffToggle')),
          onOpenDir
            ? h(Btn, { size: 'sm', kind: 'ghost', onClick: onOpenDir }, t('editor.openDir'))
            : null
        ),
        diffOpen ? h(RemoteFileConflictDiff, { data: diff, state: diffState }) : null
      )
    }

    function RemoteFileEditBar(props) {
      const status = props.status || { state: 'clean' }
      const state = status.state || 'clean'
      const outcome = String(status.outcome || '')
      const unknown = state === 'error' && outcome === 'unknown'
      const tone = state === 'error' ? 'error' : state === 'conflict' ? 'warn' : state === 'saved' ? 'success' : 'neutral'
      const time = state === 'conflict' || state === 'error' ? '' : fileClock(status.lastSyncedAt)
      const editor = props.edit?.editor || {}
      const localName = String(props.edit?.localName || '')
      const showSave = state !== 'error' && state !== 'conflict'
      const showConflictActions = state === 'conflict'
      const showRetry = state === 'error'
      const retryLabel = unknown ? t('editor.recheck') : t('editor.retry')
      return h('div', { className: 'sshR-files-editbar', 'data-state': state },
        h('div', { className: 'sshR-files-editbar-main' },
          h(StateDot, { tone, size: 8 }),
          h('span', { className: 'sshR-files-editbar-text' }, editStatusText(status)),
          time ? h('span', { className: 'sshR-files-editbar-time' }, `· ${time}`) : null,
          h('span', { className: 'sshR-files-editbar-local' },
            `${editor.name || t('editor.localEditorFallback')}${localName ? ` · ${localName}` : ''}`),
          h('div', { className: 'sshR-files-editbar-actions' },
            showSave
              ? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onSave }, t('editor.save'))
              : null,
            showConflictActions
              ? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onOverwrite }, t('editor.overwriteRemote'))
              : null,
            showConflictActions
              ? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onDiscard }, t('editor.discardLocal'))
              : null,
            showRetry
              ? h(Btn, { size: 'sm', kind: 'outline', disabled: props.busy, onClick: props.onRetry }, retryLabel)
              : null,
            h(Btn, { size: 'sm', kind: 'ghost', disabled: props.busy, onClick: props.onStop }, t('editor.stop'))
          )
        ),
        state === 'conflict'
          ? h(RemoteFileConflictSummary, { edit: props.edit, conflict: (props.status?.conflict) || null, onOpenDir: props.onOpenDir })
          : state === 'error'
            ? h('div', { className: 'sshR-files-edit-error' },
                h(ErrorRow, {
                  message: unknown ? t('editor.unknownDetail') : (status.message || t('common.unknownError')),
                  detail: localizedHint(status),
                  code: status.code || '',
                  onRetry: () => props.onRetry(),
                  retryLabel
                })
              )
            : null
      )
    }

    function RemoteEditorSettingsDialog({ open, onClose, onSaved }) {
      const [value, setValue] = useState('')
      const [loading, setLoading] = useState(false)
      const [saving, setSaving] = useState(false)
      const [error, setError] = useState(null)
      useEffect(() => {
        if (!open) return undefined
        let alive = true
        setError(null)
        setLoading(true)
        void api('GET', '/ssh-remote/settings')
          .then((data) => {
            if (alive) setValue(String(data?.settings?.localEditor || ''))
          })
          .catch((failure) => {
            if (alive) setError(errorMessage(failure))
          })
          .finally(() => {
            if (alive) setLoading(false)
          })
        return () => { alive = false }
      }, [open])
      const save = async () => {
        if (saving) return
        setSaving(true)
        setError(null)
        try {
          // The settings route accepts the field on its own; nothing else in
          // the settings object is written back.
          await api('POST', '/ssh-remote/settings', { settings: { localEditor: String(value || '').trim() } })
          if (onSaved) onSaved()
        } catch (failure) {
          setError(errorMessage(failure))
        } finally {
          setSaving(false)
        }
      }
      if (!open) return null
      return h(Modal, {
        open: true,
        title: t('editor.settingsTitle'),
        subtitle: t('editor.settingsSubtitle'),
        width: 480,
        onClose,
        footer: h('div', { className: 'sshR-files-settings-actions' },
          h(Btn, { kind: 'outline', disabled: saving || loading, onClick: onClose }, t('common.cancel')),
          h(Btn, { kind: 'primary', loading: saving, disabled: loading, onClick: () => void save() }, t('common.save'))
        )
      },
        loading ? h('p', { className: 'dsh-ssh-files-note' }, t('files.loading')) : null,
        h(Field, { label: t('editor.settingsLabel'), hint: t('editor.settingsHint') },
          h(Input, {
            value,
            placeholder: t('editor.settingsPlaceholder'),
            autoFocus: true,
            disabled: loading,
            onChange: (next) => setValue(next)
          })
        ),
        error ? h(ErrorRow, { message: error, className: 'sshR-files-edit-error' }) : null
      )
    }

    function RemoteFilePreviewBody(props) {
      const coords = parseRemoteAddress(tabAddress(props), REMOTE_FILE_PREFIX)
      const hostId = coords?.hostId || ''
      const path = coords?.path || ''
      const [state, setState] = useState({ status: 'loading' })
      const [hostKind, setHostKind] = useState('')
      const [edit, setEdit] = useState(null)
      const [status, setStatus] = useState(null)
      const [busy, setBusy] = useState(false)
      const [actionError, setActionError] = useState(null)
      const [settingsOpen, setSettingsOpen] = useState(false)
      // UI-A11Y-08: the destructive "stop editing" confirmation.
      const [stopConfirmOpen, setStopConfirmOpen] = useState(false)
      const [tick, setTick] = useState(0)
      const visible = useVisibility()
      const editIdRef = useRef('')
      const sessionAddress = hostId && path ? remoteFileAddress(hostId, path) : ''

      // Register the sidebar close hook once per app so closing the preview tab
      // stops the session before the component unmounts.
      useEffect(() => {
        ensureFilesCloseHandler()
      }, [])

      useEffect(() => {
        if (!hostId || !path) {
          setState({ status: 'failed', error: t('files.failed') })
          return undefined
        }
        let alive = true
        setState({ status: 'loading' })
        void api('GET', `/ssh-remote/files/preview?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}&maxBytes=${REMOTE_FILE_LIMIT}`)
          .then((data) => {
            if (!alive) return
            // PERF-03: size and mtime come from this same answer (the Host stats
            // before it reads), so the preview never asks /files/stat again.
            const statFields = previewToolbarStat(data)
            setState({
              status: 'ready',
              text: data.text || '',
              truncated: data.truncated === true,
              binary: data.binary === true,
              bytes: Number(data.bytes) || 0,
              size: statFields.size,
              mtime: statFields.mtime
            })
          })
          .catch((failure) => {
            if (!alive) return
            if (failure.code === 'file-is-directory') setState({ status: 'directory' })
            else setState({ status: 'failed', error: fileFailureText(failure), code: failure.code || '' })
          })
        return () => { alive = false }
      }, [hostId, path, tick])

      // PERF-03: /files/stat is not fetched here. The preview answer already
      // carries the full remote size and the mtime (a second stat was one extra
      // SFTP channel per open/reload); `mode` was never read by this pane.
      useEffect(() => {
        if (!hostId) return undefined
        let alive = true
        void api('GET', '/ssh-remote/hosts')
          .then((data) => {
            if (!alive) return
            const row = (data.hosts || []).find((candidate) => String(candidate.id) === hostId)
            setHostKind(String(row?.kind || ''))
          })
          .catch(() => {
            // leave the kind unknown: the edit button stays hidden
          })
        return () => { alive = false }
      }, [hostId])

      // Closing the tab (or navigating it to another file) stops this session. The
      // sidebar close handler normally fires first; this effect is the fallback
      // for hosts without sidebarRight. The ref keeps the id independent of state
      // so a second preview tab for the same file cannot steal it.
      useEffect(() => {
        editIdRef.current = ''
        setEdit(null)
        setStatus(null)
        setActionError(null)
        setStopConfirmOpen(false)
        return () => {
          const editId = editIdRef.current
          editIdRef.current = ''
          if (!editId) return
          if (sessionAddress) activeFileEdits.delete(sessionAddress)
          void api('POST', '/ssh-remote/files/stop-edit', { editId }).catch(() => {})
        }
      }, [sessionAddress])

      // Poll the session state while the page is visible. The route is read-only:
      // polling never triggers a sync (E.5).
      useEffect(() => {
        if (!edit || !visible) return undefined
        let alive = true
        const poll = async () => {
          try {
            const data = await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(edit.editId)}`)
            if (alive) setStatus(data)
          } catch (failure) {
            if (alive) setStatus((prev) => ({ ...(prev || {}), state: 'error', message: failure.message }))
          }
        }
        void poll()
        const timer = setInterval(() => {
          // 后台轮询失败只降级不外报：状态栏保留上一次结果，下一 tick 自愈。
          void poll().catch((error) => pollFailure(error, 'files'))
        }, REMOTE_EDIT_POLL_MS)
        return () => { alive = false; clearInterval(timer) }
      }, [edit, visible])

      // One read-only status fetch, used after a failed save/check so the bar shows
// the authoritative outcome instead of guessing from the HTTP error.
      const loadEditStatus = async (editId) => {
        try {
          return await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(editId)}`)
        } catch {
          return null
        }
      }

      const openEditor = async () => {
        if (busy) return
        if (edit) {
          // 「编辑中」 click: bring the status back into focus by refreshing once.
          try {
            const data = await api('GET', `/ssh-remote/files/edit-status?editId=${encodeURIComponent(edit.editId)}`)
            setStatus(data)
          } catch {
            // the poll will report the failure next tick
          }
          return
        }
        if (hostKind !== 'ssh') return
        setBusy(true)
        setActionError(null)
        try {
          const data = await api('POST', '/ssh-remote/files/open-local', { hostId, path })
          const record = {
            editId: data.editId,
            editor: data.editor || {},
            // Only the basename is kept: the temp path never belongs in the UI.
            localName: remotePathBase(data.localPath || path),
            name: remotePathBase(data.localPath || path),
            baseline: data.baseline || {}
          }
          setEdit(record)
          editIdRef.current = String(data.editId || '')
          setStatus({
            state: 'clean',
            message: '',
            lastSyncedAt: new Date().toISOString(),
            remoteMtimeMs: data.mtime ?? null,
            baseline: data.baseline || {},
            conflict: null
          })
          if (sessionAddress) activeFileEdits.set(sessionAddress, data.editId)
          ensureFilesCloseHandler()
          showFilesNotice(t('editor.notice.opened', { name: record.editor.name || t('editor.localEditorFallback') }))
        } catch (failure) {
          setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
        } finally {
          setBusy(false)
        }
      }

      const saveToRemote = async (force) => {
        if (!edit || busy) return
        const editId = edit.editId
        setBusy(true)
        setActionError(null)
        try {
          const data = await api('POST', '/ssh-remote/files/upload', { editId, force: force === true })
          setStatus((prev) => ({
            ...(prev || {}),
            state: data.state || 'saved',
            outcome: '',
            code: '',
            hint: '',
            hintEn: '',
            message: '',
            lastSyncedAt: data.savedAt || new Date().toISOString(),
            remoteMtimeMs: data.remoteMtimeMs ?? prev?.remoteMtimeMs ?? null,
            conflict: null
          }))
        } catch (failure) {
          // The route/status carries the authoritative state (conflict details,
          // `outcome: unknown` vs `not-executed`). Polling it once beats
          // reconstructing it from the HTTP body.
          const latest = await loadEditStatus(editId)
          if (latest) {
            setStatus(latest)
          } else if (failure.code === 'file-remote-changed') {
            setStatus((prev) => ({
              ...(prev || {}),
              state: 'conflict',
              outcome: '',
              message: failure.message,
              conflict: {
                localSha256: failure.localSha256 || '',
                localSize: failure.localSize ?? prev?.conflict?.localSize,
                remoteSha256: failure.remoteSha256 ?? prev?.conflict?.remoteSha256,
                remoteMtimeMs: failure.remoteMtimeMs ?? null,
                remoteSize: failure.remoteSize ?? null
              }
            }))
          } else {
            setStatus((prev) => ({
              ...(prev || {}),
              state: 'error',
              outcome: String(failure.outcome || ''),
              message: failure.message,
              code: failure.code || '',
              hint: failure.hint || '',
              hintEn: ''
            }))
          }
          // No status at all means the plugin stopped answering; only then is a
          // separate error row justified (the bar already explains the state).
          if (!latest) setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
        } finally {
          setBusy(false)
        }
      }

      const discardLocal = async () => {
        if (!edit || busy) return
        const editId = edit.editId
        setBusy(true)
        setActionError(null)
        try {
          const data = await api('POST', '/ssh-remote/files/discard-local', { editId })
          setStatus(data)
          showFilesNotice(t('editor.notice.discarded'))
        } catch (failure) {
          const latest = await loadEditStatus(editId)
          if (latest) setStatus(latest)
          else setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
        } finally {
          setBusy(false)
        }
      }

      const stopEditing = async () => {
        if (!edit || busy) return
        const editId = edit.editId
        editIdRef.current = ''
        setBusy(true)
        try {
          await api('POST', '/ssh-remote/files/stop-edit', { editId })
        } catch {
          // stop is idempotent; an already-gone session is fine
        }
        if (sessionAddress) activeFileEdits.delete(sessionAddress)
        setEdit(null)
        setStatus(null)
        setActionError(null)
        setBusy(false)
        showFilesNotice(t('editor.notice.stopped'))
      }

      // UI-A11Y-08: only a conflicted/failed session asks before it throws the
      // local copy away; a clean session keeps the one-click stop it always had.
      const requestStop = () => {
        if (!edit || busy) return
        if (editorStopNeedsConfirm(status)) {
          setStopConfirmOpen(true)
          return
        }
        void stopEditing()
      }

      const reload = () => {
        if (busy) return
        setTick((value) => value + 1)
      }

      const download = async () => {
        if (busy) return
        setBusy(true)
        setActionError(null)
        try {
          await downloadRemoteFile(hostId, path, remotePathBase(path))
        } catch (failure) {
          setActionError({ message: fileFailureText(failure), detail: localizedHint(failure), code: failure.code || '' })
        } finally {
          setBusy(false)
        }
      }

      const editBlock = (() => {
        if (!hostId || !path) return t('editor.sshOnly')
        if (hostKind !== 'ssh') return t('editor.sshOnly')
        // PERF-03: the size comes from the preview answer now (same full remote
        // size for SSH); an unknown size never blocks the button, the Host would
        // answer `file-too-large` instead.
        if (state.status === 'ready' && Number.isFinite(state.size) && state.size > REMOTE_EDIT_MAX_BYTES) return t('editor.tipTooLarge')
        if (state.status === 'ready' && state.binary === true) return t('editor.tipBinary')
        return ''
      })()

      const head = h(RemoteFileToolbar, {
        path,
        stat: state.status === 'ready' ? { size: state.size, mtime: state.mtime } : null,
        hostKind,
        editing: Boolean(edit),
        busy,
        editBlock,
        onReload: reload,
        onDownload: () => void download(),
        onEdit: () => void openEditor()
      })
      const statusBar = edit
        ? h(RemoteFileEditBar, {
            edit,
            status,
            busy,
            onSave: () => void saveToRemote(false),
            onOverwrite: () => void saveToRemote(true),
            onDiscard: () => void discardLocal(),
            onRetry: () => void saveToRemote(false),
            onStop: () => requestStop(),
            onOpenDir: () => openRemoteDirectory(hostId, path)
          })
        : null
      const errorRow = actionError
        ? h('div', { className: 'sshR-files-edit-error' },
            h(ErrorRow, {
              message: actionError.message,
              detail: actionError.detail,
              code: actionError.code,
              onDismiss: () => setActionError(null)
            }),
            actionError.code === 'editor-unavailable'
              ? h(Btn, { size: 'sm', kind: 'outline', onClick: () => setSettingsOpen(true) }, t('editor.openSettings'))
              : null
          )
        : null
      const settings = h(RemoteEditorSettingsDialog, {
        open: settingsOpen,
        onClose: () => setSettingsOpen(false),
        onSaved: () => {
          setSettingsOpen(false)
          void openEditor()
        }
      })
      // Rendered in every branch below: the confirmation only mounts when its
      // `open` flag is true, so a state change never unmounts it mid-decision.
      const stopConfirm = h(Modal, {
        open: stopConfirmOpen,
        title: t('editor.stopConfirmTitle'),
        subtitle: t('editor.stopConfirmBody'),
        width: 420,
        onClose: () => setStopConfirmOpen(false),
        footer: h('div', { className: 'sshR-files-settings-actions' },
          h(Btn, { kind: 'outline', disabled: busy, onClick: () => setStopConfirmOpen(false) }, t('editor.stopConfirmKeep')),
          h(Btn, {
            kind: 'danger',
            disabled: busy,
            onClick: () => {
              setStopConfirmOpen(false)
              void stopEditing()
            }
          }, t('editor.stopConfirmStop'))
        )
      })

      if (state.status === 'loading') {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.loading')))
      }
      if (state.status === 'failed') {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
          h(ErrorRow, {
            message: state.error || t('files.failed'),
            code: state.code || '',
            onRetry: reload,
            retryLabel: t('files.retry')
          })
        )
      }
      if (state.status === 'directory') {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.directory')))
      }
      if (state.binary) {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.binary')))
      }
      if (!state.text && state.bytes === 0) {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.emptyFile')))
      }
      return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings, stopConfirm,
        state.truncated ? h('p', { className: 'dsh-ssh-files-note' }, t('files.truncated')) : null,
        h('pre', { className: 'dsh-ssh-file-code' }, state.text || '')
      )
    }

    // The row's files action reveals the workspace and opens the remote file
    // tree in the right sidebar. openTab needs a session in the active pane, so
    // the call is retried briefly while the workspace navigation settles.
    //
    // There is deliberately no fallback to the native `files` tab: that tab reads
    // the local (empty) anchor, which §S.5/§S.8 forbid for remote editing. If the
    // remote registry never appears, the user gets a notice instead.
    function openWorkspaceFiles(workspace) {
      const nativeId = String(workspace?.nativeWorkspaceId || '')
      if (!nativeId) return false
      try {
        const ui = runtimeCtx?.get?.('uiWorkspace')
        if (ui && typeof ui.openWorkspace === 'function') ui.openWorkspace(nativeId)
      } catch {
        // the current session may still resolve below
      }
      let right = null
      try { right = runtimeCtx?.get?.('sidebarRight') } catch { right = null }
      if (!right || (typeof right.openTab !== 'function' && typeof right.openResource !== 'function')) {
        showFilesNotice(t('files.unavailable'))
        return true
      }
      const hostId = String(workspace.hostId || '')
      const remotePath = String(workspace.remotePath || '')
      if (!hostId || !remotePath) {
        showFilesNotice(t('files.unavailable'))
        return false
      }
      ensureFilesTimerDisposer()
      let attempts = 0
      const retry = () => {
        attempts += 1
        if (attempts < 12) scheduleFilesTimer(show, 120)
        else showFilesNotice(t('files.unavailable'))
      }
      const show = () => {
        // 90-apply installs the registry asynchronously; until then there is no
        // safe tab to open.
        if (!remoteFilesTabReady) {
          retry()
          return
        }
        try {
          if (typeof right.openResource === 'function') {
            right.openResource(remoteFilesAddress(hostId, remotePath), { kind: REMOTE_FILES_KIND })
          } else {
            right.openTab(REMOTE_FILES_KIND, { params: { hostId, path: remotePath } })
          }
        } catch {
          retry()
        }
      }
      scheduleFilesTimer(show, 120)
      return true
    }