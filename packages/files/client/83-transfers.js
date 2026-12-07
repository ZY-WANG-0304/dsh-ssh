// part: 83-transfers -- transfer queue panel (83 verbatim)
// 传输队列界面（本机/远端双向 + 上传表单）。逐字来自聚合
// lib/client/83-transfers.js；依赖 15 的原子、25 的 fmtBytes/fmtRelative/
// useVisibility、20 的 api、80 的 LocalBrowser（本机目标选择）、50 的 pollFailure。
// 自带 DICT.zh/en 扩展（Object.assign，随文件一起搬来）。
// ---- verbatim copy below ----
    // ── transfer queue panel (0.6.0 W4b-1) ─────────────────────────────────
    // Pure view over the W4a transfer backend. The queue, the `.part` protocol,
    // the concurrency gates and the conflict strategies all live in
    // lib/transfer.js; this part only renders the frozen `task` snapshot that
    // `GET /ssh-remote/transfer/list` returns, forwards a cancel and forwards a
    // retry of a failed/cancelled task (`POST /ssh-remote/transfer/retry`).
    //
    // Snapshot fields (lib/transfer.js project(), do not invent more):
    //   { id, op, hostId, state, createdAt, startedAt, endedAt,
    //     files:{total,done},
    //     progress:{totalBytes,transferredBytes,bytesPerSec,etaSec,
    //               filesDone,filesTotal,currentFile},
    //     error:{code,message,hint,hintEn,retryable}, attempts }
    // `state` is one of queued|running|done|failed|cancelled.
    //
    // Polling: one read on mount, then a read every TRANSFER_POLL_MS while the
    // page is visible. C4: only a queue with a queued/running task really needs
    // that cadence; an idle queue rereads when TRANSFER_IDLE_POLL_MS have passed
    // (the 900 ms interval only wakes the check up, so the timer shape and its
    // disposer never change and a task that starts is picked up without a new
    // timer). Hidden pages do not talk to the Host; becoming visible refreshes
    // once immediately. The timer and the visibility listener are both torn down
    // on unmount. No global keyboard listener is added here.
    //
    // A local absolute path may be rendered in this panel (plan §九 allows it),
    // but it never reaches a log, a console line or a hint string: the Host
    // already redacts `error` before it hands the snapshot over.
    Object.assign(DICT.zh, {
      'transfers.title': '传输队列',
      'transfers.count': '{count} 个任务',
      'transfers.refresh': '刷新',
      'transfers.empty': '还没有传输任务',
      'transfers.emptyHint': '上传本机文件到远端，或把远端文件下载到本机，进度会显示在这里。',
      'transfers.upload': '上传文件',
      'transfers.loadFailed': '传输队列加载失败',
      'transfers.noHost': '没有选中的设备，无法查看传输队列',
      'transfers.cancel': '取消',
      'transfers.cancelling': '取消中…',
      'transfers.retry': '重试',
      'transfers.retrying': '重试中…',
      'transfers.retryFailed': '重试失败，任务可能已过期；刷新列表后再试。',
      'transfers.retryBusy': '队列已满或任务还在跑，稍后再试。',
      'transfers.eta': '剩余 {eta}',
      'transfers.progressText': '{name}：已传 {percent}%（{done} / {total}）',
      'transfers.live': '传输队列：{running} 个进行中，{failed} 个失败',
      'transfers.failedFallback': '传输失败',
      'transfers.taskFiles': '{done}/{total} 个文件',
      'transfers.taskUnnamed': '传输任务',
      'transfers.state.queued': '排队中',
      'transfers.state.running': '传输中',
      'transfers.state.done': '已完成',
      'transfers.state.failed': '失败',
      'transfers.state.cancelled': '已取消',
      'transfers.state.unknown': '未知状态',
      'transfers.upload.title': '上传文件',
      'transfers.upload.to': '目标目录：{dir}',
      'transfers.upload.noTarget': '没有远端目录，先回到文件列表再试。',
      'transfers.upload.localDir': '本机目录',
      'transfers.upload.files': '本机文件',
      'transfers.upload.loading': '正在列出文件…',
      'transfers.upload.loadFailed': '列不出这个目录的文件',
      'transfers.upload.empty': '这个目录没有文件',
      'transfers.upload.emptyHint': '换一个本机目录试试。',
      'transfers.upload.selectAll': '全选',
      'transfers.upload.clearAll': '清空',
      'transfers.upload.selected': '已选 {count} 个文件',
      'transfers.upload.conflict': '同名文件',
      'transfers.upload.conflict.rename': '重命名',
      'transfers.upload.conflict.overwrite': '覆盖',
      'transfers.upload.conflict.skip': '跳过',
      'transfers.upload.submit': '上传 {count} 个文件',
      'transfers.upload.submitting': '正在加入队列…',
      'transfers.upload.queued': '已加入传输队列',
      'transfers.upload.failedHint': '检查文件名和目标目录后再试；已选文件不会丢。'
    })
    Object.assign(DICT.en, {
      'transfers.title': 'Transfers',
      'transfers.count': '{count} tasks',
      'transfers.refresh': 'Refresh',
      'transfers.empty': 'No transfers yet',
      'transfers.emptyHint': 'Upload local files to the remote or download remote files; progress appears here.',
      'transfers.upload': 'Upload files',
      'transfers.loadFailed': 'Could not load the transfer queue',
      'transfers.noHost': 'No device selected, so the transfer queue cannot be shown',
      'transfers.cancel': 'Cancel',
      'transfers.cancelling': 'Cancelling…',
      'transfers.retry': 'Retry',
      'transfers.retrying': 'Retrying…',
      'transfers.retryFailed': 'Retry failed; the task may have expired. Refresh the list and try again.',
      'transfers.retryBusy': 'The queue is full or the task is still running; try again shortly.',
      'transfers.eta': '{eta} left',
      'transfers.progressText': '{name}: {percent}% ({done} / {total})',
      'transfers.live': 'Transfers: {running} in progress, {failed} failed',
      'transfers.failedFallback': 'Transfer failed',
      'transfers.taskFiles': '{done}/{total} files',
      'transfers.taskUnnamed': 'Transfer',
      'transfers.state.queued': 'Queued',
      'transfers.state.running': 'Transferring',
      'transfers.state.done': 'Done',
      'transfers.state.failed': 'Failed',
      'transfers.state.cancelled': 'Cancelled',
      'transfers.state.unknown': 'Unknown',
      'transfers.upload.title': 'Upload files',
      'transfers.upload.to': 'Target folder: {dir}',
      'transfers.upload.noTarget': 'No remote folder yet; reopen the files list.',
      'transfers.upload.localDir': 'Local folder',
      'transfers.upload.files': 'Files here',
      'transfers.upload.loading': 'Listing files…',
      'transfers.upload.loadFailed': 'Could not list files in this folder',
      'transfers.upload.empty': 'No files in this folder',
      'transfers.upload.emptyHint': 'Pick another local folder.',
      'transfers.upload.selectAll': 'Select all',
      'transfers.upload.clearAll': 'Clear',
      'transfers.upload.selected': '{count} selected',
      'transfers.upload.conflict': 'Same-name file',
      'transfers.upload.conflict.rename': 'Rename',
      'transfers.upload.conflict.overwrite': 'Overwrite',
      'transfers.upload.conflict.skip': 'Skip',
      'transfers.upload.submit': 'Upload {count} files',
      'transfers.upload.submitting': 'Adding to the queue…',
      'transfers.upload.queued': 'Added to the transfer queue',
      'transfers.upload.failedHint': 'Check the file names and the target folder, then retry; your selection is kept.'
    })

    const TRANSFER_POLL_MS = 900
    // C4: idle cadence. The interval above stays 900 ms (a task can start at any
    // moment and the next tick must be able to serve it); only the request rate
    // follows the queue state.
    const TRANSFER_IDLE_POLL_MS = 5000

    // A successful enqueue in the upload panel tells the queue on the same page
    // to reread at once instead of waiting out the idle cadence. A queue in
    // another window still sees the task on its next idle tick (<= 5 s).
    const transferRefreshListeners = new Set()

    function transferRefreshQueue() {
      for (const listener of [...transferRefreshListeners]) {
        try {
          listener()
        } catch {
          // One broken subscriber must not starve the others.
        }
      }
    }

    // ── i18n-02 / i18n-03: UI language and localised transfer failures ─────
    // 12-i18n-lang.js 的 isEnglishUi() 与 t() 同源，是唯一语言来源；拆分包没有
    // 12 号分片时退回文档语言（旧行为）。
    function transferUiIsEnglish() {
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

    const TRANSFER_CJK_TEXT = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u
    // i18n-03：传输任务是快照轮询，error.message 不经 api() 的中文消息改写，而是
    // 生产者语言（多数中文）。英文界面按错误码给英文句；码未知但原文已是英文时
    // 保留原文，绝不在英文界面显示中文整句。纯英文字面量，不配 zh key：中文界面
    // 显示原文，加了也没人读（与 20-api 的 FAILURE_EN 同一理由）。
    const TRANSFER_ERROR_EN = {
      'transfer-busy': 'Another transfer is still running.',
      'transfer-cancelled': 'The transfer was cancelled.',
      'transfer-connection-lost': 'The SSH connection was lost during the transfer.',
      'transfer-local-disk-full': 'Not enough space on this machine.',
      'transfer-not-found': 'That transfer task no longer exists or has expired.',
      'transfer-permission-denied': 'Permission denied on the transfer path.',
      'transfer-remote-disk-full': 'Not enough space on the remote device.',
      'transfer-source-missing': 'The source file is missing or unreadable.',
      'transfer-target-changed': 'The source or target file changed during the transfer.',
      'transfer-verify-failed': 'The transferred file did not match the expected size.'
    }

    function transferErrorText(error) {
      const item = error || {}
      const message = String(item.message || '')
      if (!transferUiIsEnglish()) return message || t('transfers.failedFallback')
      const code = String(item.code || '')
      const mapped = code ? TRANSFER_ERROR_EN[code] : ''
      if (mapped) return mapped
      if (message && !TRANSFER_CJK_TEXT.test(message)) return message
      return t('transfers.failedFallback')
    }

    // ── pure formatters (unit-tested) ──────────────────────────────────────

    function transferStateKey(state) {
      const known = {
        queued: 'transfers.state.queued',
        running: 'transfers.state.running',
        done: 'transfers.state.done',
        failed: 'transfers.state.failed',
        cancelled: 'transfers.state.cancelled'
      }
      return known[String(state || '')] || 'transfers.state.unknown'
    }

    // Integer 0..100 only when there is a real total to divide by. A missing or
    // zero total is "unknown", never a fake 100% bar.
    function transferPercent(progress) {
      const item = progress || {}
      const total = Number(item.totalBytes)
      if (!Number.isFinite(total) || total <= 0) return null
      const done = Number(item.transferredBytes)
      const value = Number.isFinite(done) && done > 0 ? done : 0
      const percent = Math.floor((value / total) * 100)
      if (percent <= 0) return 0
      if (percent >= 100) return 100
      return percent
    }

    function transferBytesText(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value < 0) return ''
      if (value < 1024) return `${Math.round(value)} B`
      const units = ['KiB', 'MiB', 'GiB']
      let size = value / 1024
      let index = 0
      while (size >= 1024 && index < units.length - 1) {
        size /= 1024
        index += 1
      }
      const digits = size >= 100 ? 0 : 1
      return `${size.toFixed(digits)} ${units[index]}`
    }

    function transferRateText(bytesPerSec) {
      const value = Number(bytesPerSec)
      if (!Number.isFinite(value) || value <= 0) return ''
      return `${transferBytesText(value)}/s`
    }

    // A missing, negative or blank ETA is '' rather than an invented "0s".
    function transferEtaText(etaSec) {
      const value = Number(etaSec)
      if (!Number.isFinite(value) || value <= 0) return ''
      if (value < 1) return '<1s'
      const total = Math.round(value)
      const hours = Math.floor(total / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const seconds = total % 60
      if (hours > 0) return `${hours}h ${minutes}m`
      if (minutes > 0) return `${minutes}m ${seconds}s`
      return `${seconds}s`
    }

    // `currentFile` may be a local or a remote absolute path; only its tail is a
    // user-facing name. Multi-file tasks use the files count instead.
    function transferBaseName(path) {
      const text = String(path || '').replace(/[\\/]+$/u, '')
      if (!text) return ''
      const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'))
      return cut >= 0 ? text.slice(cut + 1) : text
    }

    function transferTaskName(task) {
      const item = task || {}
      const progress = item.progress || {}
      const files = item.files || {}
      let total = Number(files.total)
      if (!Number.isFinite(total)) total = Number(progress.filesTotal)
      let done = Number(files.done)
      if (!Number.isFinite(done)) done = Number(progress.filesDone)
      if (!Number.isFinite(done) || done < 0) done = 0
      if (Number.isFinite(total) && total > 1) {
        return t('transfers.taskFiles', { done: done, total: total })
      }
      const current = transferBaseName(progress.currentFile)
      if (current) return current
      return t('transfers.taskUnnamed')
    }

    function transferStateTone(state) {
      const key = String(state || '')
      if (key === 'running') return 'progress'
      if (key === 'done') return 'success'
      if (key === 'failed') return 'error'
      return 'neutral'
    }

    // The snapshot carries both hint languages; pick the one the plugin UI speaks
    // (i18n-02: same source as t(), not the host document language).
    function transferErrorHint(error) {
      if (!error) return ''
      const english = transferUiIsEnglish()
      const hint = english ? (error.hintEn || error.hint) : (error.hint || error.hintEn)
      return String(hint || '')
    }

    // ── C4: poll cadence, snapshot merge and assistive copy ─────────────────
    // Every helper below is pure so the 60 s request-rate and the "same payload
    // keeps the same rows" contracts can be unit-tested from the real source.

    // True when at least one task is queued or running: the row can change on any
    // tick, so the queue keeps the 900 ms cadence.
    function transferHasActiveTasks(tasks) {
      for (const task of Array.isArray(tasks) ? tasks : []) {
        const state = String((task && task.state) || '')
        if (state === 'queued' || state === 'running') return true
      }
      return false
    }

    /**
     * Should one interval tick issue a read? An active queue says yes on every
     * tick; an idle one only once TRANSFER_IDLE_POLL_MS have passed since the
     * last read. The caller filters hidden pages before asking.
     */
    function transferPollDue(input) {
      const source = input || {}
      if (source.active === true) return true
      const now = Number(source.now)
      const last = Number(source.lastPollAt)
      if (!Number.isFinite(now) || !Number.isFinite(last)) return true
      return now - last >= TRANSFER_IDLE_POLL_MS
    }

    /**
     * Identity key of everything one row renders. Two snapshots with the same key
     * paint the same pixels, so the old task object can be kept and the memoized
     * row can skip its re-render.
     */
    function transferTaskSignature(task) {
      const item = task || {}
      const files = item.files || {}
      const progress = item.progress || {}
      const error = item.error || {}
      return JSON.stringify([
        String(item.id || ''),
        String(item.state || ''),
        String(item.op || ''),
        Number(item.attempts) || 0,
        files.total ?? null,
        files.done ?? null,
        progress.totalBytes ?? null,
        progress.transferredBytes ?? null,
        progress.bytesPerSec ?? null,
        progress.etaSec ?? null,
        progress.filesDone ?? null,
        progress.filesTotal ?? null,
        String(progress.currentFile || ''),
        String(error.code || ''),
        String(error.message || ''),
        String(error.hint || ''),
        String(error.hintEn || ''),
        error.retryable === true
      ])
    }

    /**
     * Reconcile one `/transfer/list` answer with the rows already on screen.
     * Returns the previous array reference when nothing rendered changed (React
     * then bails out of the commit); otherwise a new array that reuses every task
     * object whose rendered content is identical, which is what lets the memoized
     * rows stay still while one row's progress moves.
     */
    function transferMergeTasks(previous, incoming) {
      const rows = Array.isArray(incoming) ? incoming : []
      const before = Array.isArray(previous) ? previous : []
      const byId = new Map()
      for (const row of before) {
        const id = String((row && row.id) || '')
        if (id) byId.set(id, row)
      }
      let changed = before !== previous || before.length !== rows.length
      const next = new Array(rows.length)
      for (let index = 0; index < rows.length; index += 1) {
        const task = rows[index]
        const id = String((task && task.id) || '')
        const old = id ? byId.get(id) : undefined
        const kept = old && transferTaskSignature(old) === transferTaskSignature(task) ? old : task
        next[index] = kept
        if (!changed && kept !== before[index]) changed = true
      }
      return changed ? next : previous
    }

    function transferLiveSummary(tasks) {
      const counts = { running: 0, failed: 0 }
      for (const task of Array.isArray(tasks) ? tasks : []) {
        const state = String((task && task.state) || '')
        if (state === 'queued' || state === 'running') counts.running += 1
        else if (state === 'failed') counts.failed += 1
      }
      return counts
    }

    // The live region only re-speaks when its text really changes: an identical
    // string is not re-announced by a screen reader.
    function transferLiveText(tasks) {
      const counts = transferLiveSummary(tasks)
      if (counts.running === 0 && counts.failed === 0) return ''
      return t('transfers.live', counts)
    }

    // `aria-valuetext` says what the bar means: which file, how far, how much of
    // how much. An unknown total keeps the bar indeterminate and speaks nothing.
    function transferProgressLabel(task) {
      const progress = (task && task.progress) || {}
      const percent = transferPercent(progress)
      if (percent === null) return ''
      const transferred = Number(progress.transferredBytes)
      const total = Number(progress.totalBytes)
      return t('transfers.progressText', {
        name: transferTaskName(task),
        percent,
        done: transferBytesText(Number.isFinite(transferred) && transferred > 0 ? transferred : 0),
        total: transferBytesText(total)
      })
    }

    // ── one queue row ──────────────────────────────────────────────────────
    function TransferRow(props) {
      const task = props.task || {}
      const state = String(task.state || '')
      const progress = task.progress || {}
      const percent = transferPercent(progress)
      const name = transferTaskName(task)
      const progressLabel = transferProgressLabel(task)
      const busy = props.busy === true
      const failed = state === 'failed'
      const error = task.error || {}
      const cancelable = (state === 'queued' || state === 'running') && typeof props.onCancel === 'function'
      // A retry re-runs the task from its `.part`, so it only makes sense for a
      // row the engine has stopped: a failed or a cancelled one. `done` keeps no
      // button, and a running row keeps the cancel action instead. A row that
      // already spawned a retry (`retried`) keeps its entry hidden: the Host has
      // not swept the old task yet, and a second click would aim another task at
      // the same `.part`.
      const retryable = (state === 'failed' || state === 'cancelled') && typeof props.onRetry === 'function' && props.retried !== true
      const [retrying, setRetrying] = useState(false)
      const doRetry = async () => {
        // Local guard first: the click that lands while the request is in flight
        // must not queue a second one, even before React re-renders the button.
        if (retrying) return
        setRetrying(true)
        try {
          await props.onRetry(task)
        } finally {
          setRetrying(false)
        }
      }

      const meta = []
      const transferred = Number(progress.transferredBytes)
      const total = Number(progress.totalBytes)
      if (Number.isFinite(total) && total > 0) {
        meta.push(`${transferBytesText(transferred)} / ${transferBytesText(total)}`)
      } else if (Number.isFinite(transferred) && transferred > 0) {
        meta.push(transferBytesText(transferred))
      }
      const rate = transferRateText(progress.bytesPerSec)
      if (rate && state === 'running') meta.push(rate)
      const eta = transferEtaText(progress.etaSec)
      if (eta && state === 'running') meta.push(t('transfers.eta', { eta: eta }))

      return h('div', { className: 'sshR-transfer-row', 'data-state': state },
        h('span', { className: 'sshR-transfer-op', 'aria-hidden': 'true' },
          h(Icon, { name: task.op === 'download' ? 'chevronDown' : 'chevronUp', size: 14 })
        ),
        h('div', { className: 'sshR-transfer-main' },
          h('div', { className: 'sshR-transfer-head' },
            h('span', { className: 'sshR-transfer-name sshR-truncate', title: name }, name),
            h(Tag, { tone: transferStateTone(state) }, t(transferStateKey(state)))
          ),
          // UI-A11Y-03: the bar is a real progressbar; the indeterminate branch
          // (no known total) omits aria-valuenow instead of faking 0 %.
          h('div', {
            className: 'sshR-transfer-bar',
            role: 'progressbar',
            'aria-label': name,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': percent === null ? undefined : percent,
            'aria-valuetext': progressLabel || undefined,
            'data-state': state,
            'data-indeterminate': percent === null ? 'true' : 'false'
          },
            h('div', {
              className: 'sshR-transfer-bar-fill',
              style: percent === null ? undefined : { '--sshR-progress': percent + '%' }
            })
          ),
          meta.length > 0 ? h('div', { className: 'sshR-transfer-meta' },
            meta.map((text, index) => h('span', { key: index, className: 'sshR-transfer-meta-item' }, text))
          ) : null,
          failed ? h(ErrorRow, {
            className: 'sshR-transfer-error',
            // i18n-03: the row never shows the producer's Chinese sentence on an
            // English UI; a known code maps to its own English line, an English
            // sentence is kept, and only an unknown Chinese one falls back.
            message: transferErrorText(error),
            detail: transferErrorHint(error) || undefined,
            code: String(error.code || '') || undefined
          }) : null
        ),
        cancelable ? h(Btn, {
          kind: 'outline',
          size: 'sm',
          className: 'sshR-transfer-cancel',
          disabled: busy,
          loading: busy,
          onClick: () => props.onCancel(task)
        }, busy ? t('transfers.cancelling') : t('transfers.cancel')) : null,
        // A plain <button> (part 84 sets the same precedent) because the retry
        // entry carries a stable `data-testid` the shell button wrapper does not
        // forward; the look comes from the compact-button declarations in
        // 39-styles-transfers.js, so this row invents no second visual.
        retryable ? h('button', {
          type: 'button',
          className: 'sshR-transfer-retry',
          'data-testid': 'transfer-retry',
          disabled: retrying,
          'aria-busy': retrying ? 'true' : undefined,
          title: t('transfers.retry'),
          onClick: () => { void doRetry() }
        }, retrying ? t('transfers.retrying') : t('transfers.retry')) : null
      )
    }

    // One row's props are primitives plus two stable callbacks (useCallback in the
    // queue below) and a task object that the merge keeps while its content is
    // equal, so memo can skip the ~15-element rebuild of every unchanged row. The
    // wrapper is a top-level const so its identity never changes between renders;
    // React.memo is optional because the bare vm harnesses evaluate this part
    // without one.
    const TRANSFER_ROW_MEMO = typeof React.memo === 'function' ? React.memo : function (component) { return component }
    const TransferRowMemo = TRANSFER_ROW_MEMO(TransferRow)

    // ── queue section ──────────────────────────────────────────────────────
    // Called by W4b-2 as `h(TransferQueue, { hostId, onOpenFiles })`.
    function TransferQueue(props) {
      const hostId = String((props && props.hostId) || '')
      const onOpenFiles = props && typeof props.onOpenFiles === 'function' ? props.onOpenFiles : null
      const [tasks, setTasks] = useState([])
      const [loading, setLoading] = useState(Boolean(hostId))
      const [loadError, setLoadError] = useState('')
      const [cancelBusy, setCancelBusy] = useState({})
      // A rejected retry (transfer-not-found, transfer-busy) lands here and is
      // shown through the queue's existing ErrorRow, never through a new toast.
      const [retryError, setRetryError] = useState(null)
      // Ids of rows this session already retried. The Host recycles a finished
      // task minutes after it ends, so the old failed row lingers next to the new
      // one; it must stop offering a second retry against the same `.part`.
      const [retriedFrom, setRetriedFrom] = useState(() => new Set())
      const mountedRef = useRef(true)
      const seqRef = useRef(0)
      const timerRef = useRef(null)
      const refreshRef = useRef(null)
      const cancelBusyRef = useRef(null)
      if (cancelBusyRef.current === null) cancelBusyRef.current = new Set()
      // C4: mirrors of the queue so a 900 ms tick can decide the cadence without
      // re-arming the interval, and every read can reset the idle window.
      const tasksRef = useRef([])
      const activeRef = useRef(false)
      const lastPollAtRef = useRef(0)

      // One funnel for every task-list update: syncs the refs above and calls
      // setState with the merged array, which React bails out of when the merge
      // returned the previous reference unchanged.
      const applyTasks = useCallback((next) => {
        tasksRef.current = next
        activeRef.current = transferHasActiveTasks(next)
        setTasks(next)
      }, [])

      const refresh = useCallback(async (options) => {
        const silent = Boolean(options && options.silent)
        if (!hostId) return
        const seq = seqRef.current + 1
        seqRef.current = seq
        lastPollAtRef.current = Date.now()
        if (!silent) setLoading(true)
        try {
          const data = await api('GET', `/ssh-remote/transfer/list?hostId=${encodeURIComponent(hostId)}`)
          if (!mountedRef.current || seq !== seqRef.current) return
          const list = Array.isArray(data && data.tasks) ? data.tasks : []
          // C4: keep the same array (and the same row objects) when nothing that
          // renders changed; only a real progress/state change repaints rows.
          applyTasks(transferMergeTasks(tasksRef.current, list))
          setLoadError('')
          if (!silent) {
            setRetryError(null)
            // A foreground read is where a recycled row disappears: forget its id
            // so the set cannot grow for the whole session.
            setRetriedFrom((prev) => {
              if (prev.size === 0) return prev
              const live = new Set(list.map((row) => String((row && row.id) || '')))
              const next = new Set()
              for (const oldId of prev) if (live.has(oldId)) next.add(oldId)
              return next.size === prev.size ? prev : next
            })
          }
        } catch (failure) {
          if (!mountedRef.current || seq !== seqRef.current) return
          // Keep the rows we already have; only a foreground read surfaces the
          // error so a flaky poll does not flicker the list away.
          if (!silent) setLoadError(errorMessage(failure))
        } finally {
          if (mountedRef.current && seq === seqRef.current && !silent) setLoading(false)
        }
      }, [hostId, applyTasks])
      refreshRef.current = refresh

      useEffect(() => {
        mountedRef.current = true
        applyTasks([])
        lastPollAtRef.current = 0
        setLoadError('')
        setCancelBusy({})
        setRetryError(null)
        setRetriedFrom(new Set())
        if (cancelBusyRef.current) cancelBusyRef.current.clear()
        seqRef.current += 1
        if (!hostId) {
          setLoading(false)
          return undefined
        }
        void refresh()
        return () => {
          mountedRef.current = false
        }
      }, [hostId, refresh, applyTasks])

      useEffect(() => {
        if (!hostId) return undefined
        const tick = () => {
          if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
          // C4: only a live queue needs the full cadence. The interval itself never
          // changes, so a task that starts is picked up within TRANSFER_POLL_MS.
          if (!transferPollDue({ active: activeRef.current, now: Date.now(), lastPollAt: lastPollAtRef.current })) return
          // 后台轮询失败只降级不外报：保留已有行，下一 tick 自愈，不弹通知。
          if (refreshRef.current) void refreshRef.current({ silent: true }).catch((error) => pollFailure(error, 'transfers'))
        }
        timerRef.current = setInterval(tick, TRANSFER_POLL_MS)
        const onVisibility = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible' && refreshRef.current) {
            // 回到前台的重拉也是后台轮询：失败只降级不外报。
            void refreshRef.current({ silent: true }).catch((error) => pollFailure(error, 'transfers'))
          }
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
        return () => {
          if (timerRef.current) {
            clearInterval(timerRef.current)
            timerRef.current = null
          }
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [hostId])

      // A task that this page's upload panel enqueues shows up at once instead of
      // waiting out the idle cadence; the listener is removed on unmount.
      useEffect(() => {
        const listener = () => {
          if (!mountedRef.current || !refreshRef.current) return
          void refreshRef.current({ silent: true }).catch(() => {})
        }
        transferRefreshListeners.add(listener)
        return () => {
          transferRefreshListeners.delete(listener)
        }
      }, [])

      const cancelTask = useCallback(async (task) => {
        const id = String((task && task.id) || '')
        if (!id) return
        if (cancelBusyRef.current && cancelBusyRef.current.has(id)) return
        if (cancelBusyRef.current) cancelBusyRef.current.add(id)
        setCancelBusy((current) => ({ ...current, [id]: true }))
        try {
          const data = await api('POST', '/ssh-remote/transfer/cancel', { id })
          if (!mountedRef.current) return
          const snapshot = data && data.task
          if (snapshot && snapshot.id) {
            applyTasks(tasksRef.current.map((row) => (String(row.id) === String(snapshot.id) ? snapshot : row)))
          } else {
            void refresh({ silent: true })
          }
        } catch (failure) {
          if (!mountedRef.current) return
          // A cancel failure (including transfer-not-found) just refetches truth.
          setLoadError(errorMessage(failure))
          void refresh({ silent: true })
        } finally {
          if (cancelBusyRef.current) cancelBusyRef.current.delete(id)
          if (mountedRef.current) {
            setCancelBusy((current) => {
              const next = { ...current }
              delete next[id]
              return next
            })
          }
        }
      }, [refresh, applyTasks])

      // Retry a failed/cancelled task from its `.part`. The Host answers with the
      // new snapshot under `task` (same key as enqueue, not `job`); it is merged
      // into the rows we already have so a retry never repaints the whole list.
      // A rejection (transfer-not-found / transfer-busy) is reported in place and
      // the truth is refetched silently -- the 900 ms poll keeps running, this
      // handler opens no second timer.
      const retryTask = useCallback(async (task) => {
        const id = String((task && task.id) || '')
        if (!id) return
        setRetryError(null)
        try {
          const data = await api('POST', '/ssh-remote/transfer/retry', { id })
          if (!mountedRef.current) return
          const snapshot = data && data.task
          if (snapshot && snapshot.id) {
            // The old row keeps its own id while the Host has not swept it yet, so
            // it would still look retryable and could aim a second task at the
            // same `.part`. Remembering the id hides that one entry for good --
            // but only when the answer is a *different* task: an in-place revival
            // (same id back) leaves no duplicate row, and hiding it would keep the
            // retry entry away the next time that record really fails.
            if (String(snapshot.id) !== id) {
              setRetriedFrom((prev) => {
                const next = new Set(prev)
                next.add(id)
                return next
              })
            }
            const rows = Array.isArray(tasksRef.current) ? tasksRef.current : []
            const at = rows.findIndex((row) => String(row.id) === String(snapshot.id))
            if (at < 0) {
              applyTasks([snapshot, ...rows])
            } else {
              const next = rows.slice()
              next[at] = snapshot
              applyTasks(next)
            }
          } else {
            void refresh({ silent: true })
          }
        } catch (failure) {
          if (!mountedRef.current) return
          // Same ErrorRow the queue already uses for a failed list read: the Host
          // message/hint is redacted server-side, so nothing local leaks here.
          // 409 (`transfer-busy`) means "queue full / still running", never "the
          // task expired", so the headline is picked by code and the Host hint
          // still explains which of the two it is.
          const busy = String((failure && failure.code) || '') === 'transfer-busy'
          setRetryError({
            message: t(busy ? 'transfers.retryBusy' : 'transfers.retryFailed'),
            detail: String((failure && failure.hint) || '') || errorMessage(failure)
          })
          void refresh({ silent: true })
        }
      }, [refresh, applyTasks])

      const head = h('div', { className: 'sshR-transfers-head' },
        h('h3', { className: 'sshR-transfers-title' }, t('transfers.title')),
        h('span', { className: 'sshR-transfers-count' }, t('transfers.count', { count: tasks.length })),
        h('div', { className: 'sshR-transfers-actions' },
          h(Btn, {
            kind: 'ghost',
            size: 'icon',
            title: t('transfers.refresh'),
            'aria-label': t('transfers.refresh'),
            disabled: loading,
            icon: h(Icon, { name: 'rotate', size: 14 }),
            onClick: () => void refresh()
          })
        )
      )

      let body
      if (!hostId) {
        body = h(EmptyState, { title: t('transfers.noHost') })
      } else if (loading && tasks.length === 0 && !loadError) {
        body = h('div', { className: 'sshR-transfers-loading' },
          h(Spinner, { size: 14 }),
          h('span', { className: 'sshR-caption' }, t('common.loading'))
        )
      } else if (tasks.length === 0 && loadError) {
        body = h(ErrorRow, {
          message: t('transfers.loadFailed'),
          detail: loadError,
          onRetry: () => void refresh()
        })
      } else if (tasks.length === 0) {
        body = h('div', { className: 'sshR-transfers-body' },
          // A retry that lost its row (the task expired and the silent refetch
          // dropped it) still says so before the empty state takes over.
          retryError ? h(ErrorRow, {
            className: 'sshR-transfers-error',
            message: retryError.message,
            detail: retryError.detail || undefined
          }) : null,
          h(EmptyState, {
            icon: h(Icon, { name: 'box', size: 20 }),
            title: t('transfers.empty'),
            hint: t('transfers.emptyHint'),
            action: onOpenFiles
              ? h(Btn, { kind: 'primary', size: 'sm', onClick: () => onOpenFiles() }, t('transfers.upload'))
              : undefined
          })
        )
      } else {
        body = h('div', { className: 'sshR-transfers-body' },
          loadError ? h(ErrorRow, {
            className: 'sshR-transfers-error',
            message: t('transfers.loadFailed'),
            detail: loadError,
            onRetry: () => void refresh()
          }) : null,
          retryError ? h(ErrorRow, {
            className: 'sshR-transfers-error',
            message: retryError.message,
            detail: retryError.detail || undefined
          }) : null,
          h('div', { className: 'sshR-transfers-list' },
            tasks.map((task, index) => h(TransferRowMemo, {
              key: String(task.id || `row-${index}`),
              task: task,
              busy: Boolean(cancelBusy[String(task.id || '')]),
              retried: retriedFrom.has(String(task.id || '')),
              onCancel: cancelTask,
              onRetry: retryTask
            }))
          )
        )
      }

      // UI-A11Y-03: a permanent polite live region speaks queue state changes
      // (started/finished/failed) without re-announcing on every 900 ms poll --
      // identical text is not repeated by a screen reader.
      return h('div', { className: 'sshR-transfers', 'data-testid': 'transfer-queue' },
        h('div', { className: 'sshR-sr-only', role: 'status', 'aria-live': 'polite' }, transferLiveText(tasks)),
        head,
        body
      )
    }

    // ── upload panel (0.6.0 W4b-2) ─────────────────────────────────────────
    // Called by W4b-2 as `h(TransferUploadPanel, { hostId, remoteDir, onClose })`.
    //
    // Two steps in one card: pick a folder on **this** machine with the existing
    // `LocalBrowser` (part 80 -- there is no second local picker in the bundle),
    // then tick plain files of that folder, which `GET
    // /ssh-remote/local/list-files` returns. The enqueue body is paths and
    // metadata only -- `hostId`, `op`, `localPaths`, `remoteDir`, `conflict` --
    // because the route rejects any body that spells file content (`INLINE_KEYS`
    // in lib/routes/transfer.js) and the bytes stream on the Host side (plan §九
    // "不进 JSON 中转"). Nothing in this part ever puts bytes in JSON.
    //
    // A picked absolute local path may be *rendered* here (plan §九 allows this
    // panel and the local browser, nothing else), but it never reaches a
    // `console` line, a log, or a hint string: a failed enqueue shows the Host's
    // message plus the Host's own localized hint, and the selection is kept so
    // the retry costs no re-picking. Nothing here fakes progress either -- the
    // queue sees the new task through its own `/transfer/list` poll.
    //
    // Escape closes the panel, but only from a keydown that bubbles out of the
    // panel's own controls: no global keyboard listener is added.

    const TRANSFER_CONFLICT_VALUES = ['rename', 'overwrite', 'skip']

    function transferConflictOptions() {
      return [
        { value: 'rename', label: t('transfers.upload.conflict.rename') },
        { value: 'overwrite', label: t('transfers.upload.conflict.overwrite') },
        { value: 'skip', label: t('transfers.upload.conflict.skip') }
      ]
    }

    function TransferUploadPanel(props) {
      const hostId = String((props && props.hostId) || '')
      const remoteDir = String((props && props.remoteDir) || '')
      const onClose = props && typeof props.onClose === 'function' ? props.onClose : null
      const [localDir, setLocalDir] = useState('')
      const [listing, setListing] = useState('idle')
      const [files, setFiles] = useState([])
      const [listError, setListError] = useState('')
      const [chosen, setChosen] = useState([])
      const [conflict, setConflict] = useState('rename')
      const [busy, setBusy] = useState(false)
      const [failure, setFailure] = useState(null)
      const aliveRef = useRef(true)
      const listSeqRef = useRef(0)
      useEffect(() => () => { aliveRef.current = false }, [])

      const listFiles = useCallback(async (dir) => {
        const target = String(dir || '')
        const seq = listSeqRef.current + 1
        listSeqRef.current = seq
        if (!target) {
          setListing('idle')
          setFiles([])
          setChosen([])
          return
        }
        setListing('loading')
        setListError('')
        setFiles([])
        setChosen([])
        try {
          const data = await api('GET', `/ssh-remote/local/list-files?path=${encodeURIComponent(target)}`)
          if (!aliveRef.current || seq !== listSeqRef.current) return
          setFiles(Array.isArray(data && data.entries) ? data.entries : [])
          setListing('ready')
        } catch (error) {
          if (!aliveRef.current || seq !== listSeqRef.current) return
          // The route redacts its message and hint before answering; the folder
          // being listed is never echoed into either of them.
          setListError(errorMessage(error))
          setListing('failed')
        }
      }, [])

      // `LocalBrowser` reports the folder it resolved (including the default it
      // loads on mount), so the file list follows `localDir` and nothing else.
      useEffect(() => { void listFiles(localDir) }, [localDir, listFiles])

      const chosenSet = new Set(chosen)
      const allChosen = files.length > 0 && files.every((entry) => chosenSet.has(String(entry.path)))

      const toggleFile = (path, on) => {
        const key = String(path || '')
        if (!key) return
        setChosen((current) => {
          const next = new Set(current)
          if (on) next.add(key)
          else next.delete(key)
          return [...next]
        })
      }

      const toggleAll = () => {
        setChosen(allChosen ? [] : files.map((entry) => String(entry.path)))
      }

      const submit = async () => {
        if (busy) return
        const localPaths = files
          .filter((entry) => chosenSet.has(String(entry.path)))
          .map((entry) => String(entry.path))
        if (localPaths.length === 0 || !hostId || !remoteDir) return
        setBusy(true)
        setFailure(null)
        try {
          await api('POST', '/ssh-remote/transfer/enqueue', {
            hostId,
            op: 'upload',
            localPaths,
            remoteDir,
            conflict
          })
          if (!aliveRef.current) return
          // Toast helper of part 84 (same factory scope, hoisted). The queue is
          // not touched here beyond a nudge to reread now (C4: an idle queue would
          // otherwise wait out its 5 s cadence); its poll reports the real state.
          if (typeof showFilesNotice === 'function') showFilesNotice(t('transfers.upload.queued'))
          transferRefreshQueue()
          if (onClose) onClose()
          else setBusy(false)
        } catch (error) {
          if (!aliveRef.current) return
          // Keep the selection: a rejected enqueue must not cost the user the
          // files they already ticked.
          const hint = String((error && error.hint) || '') || t('transfers.upload.failedHint')
          setFailure({ message: errorMessage(error), hint })
          setBusy(false)
        }
      }

      const head = h('div', { className: 'sshR-upload-head' },
        h('div', { className: 'sshR-upload-head-main' },
          h('h4', { className: 'sshR-upload-title' }, t('transfers.upload.title')),
          remoteDir
            ? h('p', { className: 'sshR-upload-target', title: remoteDir }, t('transfers.upload.to', { dir: remoteDir }))
            : h('p', { className: 'sshR-upload-target' }, t('transfers.upload.noTarget'))
        ),
        h('div', { className: 'sshR-upload-head-actions' },
          h(Btn, {
            kind: 'ghost',
            size: 'icon',
            title: t('common.close'),
            'aria-label': t('common.close'),
            icon: h(Icon, { name: 'x', size: 14 }),
            disabled: busy,
            onClick: () => { if (onClose && !busy) onClose() }
          })
        )
      )

      const filesBar = h('div', { className: 'sshR-upload-bar' },
        h('span', { className: 'sshR-upload-label' }, t('transfers.upload.files')),
        h('span', { className: 'sshR-upload-count' }, t('transfers.upload.selected', { count: chosen.length })),
        h(Btn, {
          kind: 'ghost',
          size: 'sm',
          disabled: busy || listing !== 'ready' || files.length === 0,
          onClick: toggleAll
        }, allChosen ? t('transfers.upload.clearAll') : t('transfers.upload.selectAll'))
      )

      let fileBody
      if (listing === 'loading') {
        fileBody = h('div', { className: 'sshR-upload-state' },
          h(Spinner, { size: 14 }),
          h('span', { className: 'sshR-caption' }, t('transfers.upload.loading'))
        )
      } else if (listing === 'failed') {
        fileBody = h(ErrorRow, {
          className: 'sshR-upload-error',
          message: t('transfers.upload.loadFailed'),
          detail: listError,
          onRetry: () => void listFiles(localDir)
        })
      } else if (files.length === 0) {
        fileBody = h(EmptyState, {
          icon: h(Icon, { name: 'box', size: 20 }),
          title: t('transfers.upload.empty'),
          hint: t('transfers.upload.emptyHint')
        })
      } else {
        fileBody = h('div', { className: 'sshR-upload-list' },
          files.map((entry) => h('div', {
            key: String(entry.path),
            className: 'sshR-upload-row',
            title: String(entry.path)
          },
            h(Check, {
              checked: chosenSet.has(String(entry.path)),
              disabled: busy,
              label: String(entry.name || entry.path || ''),
              onChange: (on) => toggleFile(entry.path, on)
            }),
            h('span', { className: 'sshR-upload-size' }, transferBytesText(entry.size))
          ))
        )
      }

      const foot = h('div', { className: 'sshR-upload-foot' },
        h('div', { className: 'sshR-upload-conflict' },
          h('span', { className: 'sshR-upload-label' }, t('transfers.upload.conflict')),
          h(SegmentedControl, {
            value: conflict,
            label: t('transfers.upload.conflict'),
            disabled: busy,
            options: transferConflictOptions(),
            onChange: (next) => {
              const value = String(next || '')
              setConflict(TRANSFER_CONFLICT_VALUES.includes(value) ? value : 'rename')
            }
          })
        ),
        h('div', { className: 'sshR-upload-actions' },
          h(Btn, {
            kind: 'outline',
            disabled: busy,
            onClick: () => { if (onClose && !busy) onClose() }
          }, t('common.cancel')),
          h(Btn, {
            kind: 'primary',
            loading: busy,
            disabled: busy || chosen.length === 0 || !hostId || !remoteDir,
            onClick: () => void submit()
          }, busy ? t('transfers.upload.submitting') : t('transfers.upload.submit', { count: chosen.length }))
        )
      )

      return h('div', {
        className: 'sshR-upload-panel',
        'data-testid': 'transfer-upload-panel',
        onKeyDown: (event) => {
          if (event.key !== 'Escape' || busy || !onClose) return
          event.stopPropagation()
          onClose()
        }
      },
        head,
        h('div', { className: 'sshR-upload-browse' },
          h('span', { className: 'sshR-upload-label' }, t('transfers.upload.localDir')),
          h(LocalBrowser, { value: localDir, onChange: setLocalDir })
        ),
        h('div', { className: 'sshR-upload-files' }, filesBar, fileBody),
        failure ? h(ErrorRow, {
          className: 'sshR-upload-error',
          // i18n-03: same code-driven localisation as a failed row.
          message: transferErrorText(failure),
          detail: failure.hint || undefined
        }) : null,
        foot
      )
    }
