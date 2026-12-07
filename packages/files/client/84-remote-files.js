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

    Object.assign(DICT.zh, {
      'files.reload': '重新加载',
      'files.download': '下载',
      'files.emptyFile': '空文件',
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

    /** Catalog hints travel bilingual; pick the one matching the UI language. */
    function localizedHint(source) {
      const english = typeof document !== 'undefined' && String(document.documentElement.lang || '').toLowerCase().startsWith('en')
      return english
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

    // Native `e7` row metrics: 30px tall, 12px radius, 16px glyphs and an
    // 18px-per-level indent. `active` is the file the preview tab is showing, so
    // the tree marks it with `aria-current` the way a native list does.
    function RemoteFileRow({ entry, depth, expanded, active, onToggle, onOpen }) {
      const style = { paddingLeft: `${8 + depth * 18}px` }
      const name = h('span', { className: 'dsh-ssh-files-name' }, entry.name)
      const icon = h('span', { className: 'dsh-ssh-files-icon' }, h(Icon, { name: entry.dir ? 'folder' : 'file', size: 16 }))
      if (entry.dir) {
        return h('button', {
          type: 'button',
          className: 'dsh-ssh-files-row',
          style,
          title: entry.path,
          'aria-expanded': expanded ? 'true' : 'false',
          onClick: () => onToggle(entry.path)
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
        title: entry.path,
        'aria-current': active ? 'true' : undefined,
        onClick: () => onOpen(entry.path)
      },
        h('span', { className: 'dsh-ssh-files-caret' }),
        icon,
        name
      )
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
      // The row the preview tab was opened from. It is local to this pane: the
      // preview lives in its own tab, so the tree marks what this pane last
      // opened rather than guessing at another tab's state.
      const [activePath, setActivePath] = useState('')
      const pending = useRef(new Set())

      const load = useCallback(async (path) => {
        if (!hostId || !path || pending.current.has(path)) return
        pending.current.add(path)
        setLevels((prev) => ({
          ...prev,
          [path]: prev[path]?.entries ? { ...prev[path], status: 'ready' } : { status: 'loading' }
        }))
        try {
          const data = await api('GET', `/ssh-remote/remote/list?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}`)
          setLevels((prev) => ({ ...prev, [path]: { status: 'ready', entries: data.entries || [] } }))
        } catch (error) {
          setLevels((prev) => ({ ...prev, [path]: { status: 'failed', error: error.message } }))
        } finally {
          pending.current.delete(path)
        }
      }, [hostId])

      useEffect(() => {
        if (root) void load(root)
      }, [root, load])

      const toggle = (path) => {
        setExpanded((prev) => {
          const next = new Set(prev)
          if (next.has(path)) next.delete(path)
          else next.add(path)
          return next
        })
        if (!levels[path]) void load(path)
      }

      const openFile = (path) => {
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
      }

      if (!hostId || !root) {
        return h('div', { className: 'dsh-ssh-files' },
          h('div', { className: 'dsh-ssh-files-tree' },
            h('p', { className: 'dsh-ssh-files-note' }, t('files.failed'))
          )
        )
      }

      const rows = []
      const walk = (path, depth) => {
        const level = levels[path]
        if (!level || level.status === 'loading') {
          rows.push(h('p', { className: 'dsh-ssh-files-note', key: `loading:${path}` }, t('files.loading')))
          return
        }
        if (level.status === 'failed') {
          rows.push(h('div', { className: 'dsh-ssh-files-failed', key: `failed:${path}` },
            h('p', { className: 'dsh-ssh-files-note' }, `${t('files.failed')}: ${level.error || ''}`),
            h('button', { type: 'button', className: 'dsh-ssh-files-retry', onClick: () => { setLevels((prev) => { const next = { ...prev }; delete next[path]; return next }); void load(path) } }, t('files.retry'))
          ))
          return
        }
        if (level.entries.length === 0) {
          rows.push(h('p', { className: 'dsh-ssh-files-note', key: `empty:${path}` }, t('files.empty')))
          return
        }
        for (const entry of level.entries) {
          rows.push(h(RemoteFileRow, {
            key: entry.path,
            entry,
            depth,
            expanded: expanded.has(entry.path),
            active: !entry.dir && entry.path === activePath,
            onToggle: toggle,
            onOpen: openFile
          }))
          if (entry.dir && expanded.has(entry.path)) walk(entry.path, depth + 1)
        }
      }
      walk(root, 0)
      // One action row above the tree (upload entry) and the transfer queue
      // under it. Neither touches the row rendering above: the tree rows are
      // still the ones `walk` pushed, in the same order.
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
          rows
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
      const [stat, setStat] = useState(null)
      const [hostKind, setHostKind] = useState('')
      const [edit, setEdit] = useState(null)
      const [status, setStatus] = useState(null)
      const [busy, setBusy] = useState(false)
      const [actionError, setActionError] = useState(null)
      const [settingsOpen, setSettingsOpen] = useState(false)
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
            setState({
              status: 'ready',
              text: data.text || '',
              truncated: data.truncated === true,
              binary: data.binary === true,
              bytes: Number(data.bytes) || 0,
              totalSize: data.size ?? null
            })
          })
          .catch((failure) => {
            if (!alive) return
            if (failure.code === 'file-is-directory') setState({ status: 'directory' })
            else setState({ status: 'failed', error: fileFailureText(failure), code: failure.code || '' })
          })
        return () => { alive = false }
      }, [hostId, path, tick])

      useEffect(() => {
        if (!hostId || !path) return undefined
        let alive = true
        setStat(null)
        void api('GET', `/ssh-remote/files/stat?hostId=${encodeURIComponent(hostId)}&path=${encodeURIComponent(path)}`)
          .then((data) => {
            if (!alive) return
            setStat({ size: data.size ?? null, mtime: data.mtime || '', mode: data.mode || '' })
          })
          .catch(() => {
            if (alive) setStat({ error: true })
          })
        return () => { alive = false }
      }, [hostId, path, tick])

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
        if (stat && stat.size != null && stat.size > REMOTE_EDIT_MAX_BYTES) return t('editor.tipTooLarge')
        if (state.status === 'ready' && state.binary === true) return t('editor.tipBinary')
        return ''
      })()

      const head = h(RemoteFileToolbar, {
        path,
        stat,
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
            onStop: () => void stopEditing(),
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

      if (state.status === 'loading') {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.loading')))
      }
      if (state.status === 'failed') {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings,
          h(ErrorRow, {
            message: state.error || t('files.failed'),
            code: state.code || '',
            onRetry: reload,
            retryLabel: t('files.retry')
          })
        )
      }
      if (state.status === 'directory') {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.directory')))
      }
      if (state.binary) {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.binary')))
      }
      if (!state.text && state.bytes === 0) {
        return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings,
          h('p', { className: 'dsh-ssh-files-note' }, t('files.emptyFile')))
      }
      return h('div', { className: 'dsh-ssh-file-preview' }, head, statusBar, errorRow, settings,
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
