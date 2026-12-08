// part: 40-background-flow -- background connection flow and JobModal (the sidebar pill was removed in 0.5.0)
    // ── background connection flow ─────────────────────────────────────────
    // A connection stays alive when the wizard is minimized: the dialog is
    // only a view over this module-level flow, and a shell pill resumes it.
    const backgroundFlow = (() => {
      const listeners = new Set()
      const state = {
        phase: 'idle',
        kind: '',
        targetKind: 'ssh',
        title: '',
        device: '',
        hostId: '',
        path: '',
        name: '',
        jobId: '',
        lines: [],
        confirm: null,
        phases: [],
        result: null,
        workspace: null,
        error: '',
        // A failure carries a mapped title plus a separate reason line.
        errorCode: '',
        errorReason: '',
        // Next action from the Host's error catalog (lib/errors.js).
        errorHint: '',
        // Spec T stage/action tokens; '' when the Host did not send one.
        errorStage: '',
        errorAction: '',
        minimized: false,
        startedAt: 0,
        endedAt: 0
      }
      let runToken = 0
      let timer = null
      const emit = () => {
        for (const fn of [...listeners]) {
          try { fn() } catch { /* a stale subscriber must not break the flow */ }
        }
      }
      const update = (patch) => { Object.assign(state, patch); emit() }
      const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null } }
      const sleep = (ms) => new Promise((resolve) => { timer = setTimeout(resolve, ms) })
      const setPhase = (key, status) => {
        const now = Date.now()
        update({
          phases: state.phases.map((row) => {
            if (row.key !== key || row.status === status) return row
            const times = row.times || {}
            if (status === 'active') times.start = times.start || now
            if (status === 'complete' || status === 'failed') times.end = times.end || now
            return { ...row, status, times }
          })
        })
      }
      const fail = (token, error) => {
        if (token !== runToken) return
        const message = errorMessage(error)
        update({
          phase: 'failed',
          error: message,
          errorCode: error?.code || '',
          errorReason: error?.reason || '',
          errorHint: error?.hint || '',
          // Spec T evidence; absent on older Hosts, so the dialog treats '' as
          // "no stage/action to show" instead of inventing one.
          errorStage: errorStageOf(error),
          errorAction: errorActionOf(error),
          lines: [...state.lines, message],
          phases: state.phases.map((row) => (row.status === 'active' ? { ...row, status: 'failed' } : row)),
          endedAt: Date.now()
        })
      }
      const pollJob = async (token, jobId) => {
        // 增量轮询：首包整段，之后只取 cursor 之后的新行；老 Host 自动退回整包。
        let cursor = null
        let lines = []
        let previousState = ''
        while (token === runToken) {
          // Keep the flow alive while hidden (it must finish), but stop paying
          // a request every 700 ms for a window nobody is looking at.
          if (typeof document !== 'undefined' && document.hidden) {
            await sleep(2000)
            continue
          }
          const data = await api('GET', jobPollUrl(jobId, cursor)).catch((error) => {
            // Plugin reload / host restart drops the in-memory job registry;
            // say so instead of polling a dead id forever.
            if (/job not found/iu.test(errorMessage(error))) {
              throw new Error(t('job.interrupted'))
            }
            throw error
          })
          if (token !== runToken) return
          const job = data.job
          const incremental = job.incremental === true && typeof job.cursor === 'number'
          const nextCursor = incremental ? job.cursor : null
          // 没有新行、状态也没变就不重渲染；轮询本身仍是 700ms。
          const changed = !incremental || nextCursor !== cursor || job.state !== previousState
          cursor = nextCursor
          previousState = job.state
          lines = mergeJobLines(lines, job, 240)
          if (changed) update({ lines })
          if (job.state === 'succeeded') {
            update({
              phase: 'done',
              result: job.result || null,
              workspace: job.result && job.result.id ? job.result : state.workspace,
              phases: state.phases.map((row) => ({ ...row, status: 'complete' })),
              endedAt: Date.now()
            })
            return
          }
          if (job.state === 'failed' || job.state === 'cancelled') {
            const failure = new Error(job.error || t('job.failed'))
            failure.code = job.errorCode || ''
            failure.reason = job.errorReason || ''
            failure.hint = job.errorHint || ''
            failure.retryable = job.errorRetryable
            throw failure
          }
          await sleep(700)
        }
      }
      const begin = (kind, options) => {
        runToken += 1
        stopTimer()
        const channelLabel = phaseChannelLabel(options.targetKind || 'ssh')
        const stages = [
          { key: 'channel', label: channelLabel, status: 'active' },
          { key: 'identify', label: t('z.phase.identify'), status: 'pending' },
          { key: 'deploy', label: t('z.phase.deploy'), status: 'pending' },
          { key: 'handshake', label: t('z.phase.handshake'), status: 'pending' },
          { key: 'workspace', label: t('z.phase.workspace'), status: 'pending' }
        ]
        // The connect phase stops at deploy; the create phase starts with the
        // channel already established and deploy being re-verified.
        const phases = kind === 'prepare'
          ? stages.slice(0, 3)
          : stages.map((row, index) => {
              if (index === 0 || index === 1) return { ...row, status: 'complete', times: { start: Date.now() - 1000, end: Date.now() } }
              if (index === 2) return { ...row, status: 'active', times: { start: Date.now() } }
              return row
            })
        update({
          phase: 'running',
          kind,
          targetKind: options.targetKind || 'ssh',
          title: kind === 'prepare' ? t('z.phase.deploy') : t('z.phase.create'),
          device: options.device || '',
          hostId: options.hostId || '',
          path: options.path || '',
          name: options.name || '',
          jobId: '',
          lines: [],
          confirm: null,
          phases,
          result: null,
          workspace: null,
          error: '',
          minimized: false,
          startedAt: Date.now(),
          endedAt: 0
        })
        return runToken
      }
      return {
        get snapshot() { return state },
        subscribe(fn) {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
        update,
        reset() {
          runToken += 1
          stopTimer()
          this.continuation = null
          update({
            phase: 'idle', kind: '', targetKind: 'ssh', title: '', device: '', hostId: '', path: '', name: '',
            jobId: '', lines: [], confirm: null, phases: [], result: null, workspace: null, error: '',
            minimized: false, startedAt: 0, endedAt: 0
          })
        },
        minimize() { update({ minimized: true }) },
        restore() { update({ minimized: false }) },
        async startPrepare(host, options = {}) {
          const token = begin('prepare', {
            device: targetLabelFor(host),
            targetKind: kindOfrow(host),
            hostId: host.id,
            path: options.path || host.defaultPath || '~'
          })
          try {
            this.update({ title: t('z.phase.deploy') })
            let probe = options.probe
            if (!probe) {
              const data = await api('POST', '/ssh-remote/hosts/test', { host: { id: host.id } })
              if (token !== runToken) return
              probe = data.probe || {}
            }
            update({
              lines: [
                `${t('z.connect')} ${targetLabelFor(host)}`,
                `${probe.platform || ''} ${probe.arch || ''} · Node ${probe.node || '—'} · ${probe.latencyMs ?? '?'}ms`
              ]
            })
            setPhase('channel', 'complete')
            setPhase('identify', 'active')
            const runtime = await this.gateInstallIfNeeded(token, host)
            if (runtime === 'gated') return
            await this.runPrepareJob(token, host)
          } catch (error) {
            fail(token, error)
          }
        },
        // Show an install-confirmation card inside the deploy stage before
        // touching the remote: target, version, path and size.
        async gateInstallIfNeeded(token, host) {
          const data = await api('POST', '/ssh-remote/hosts/runtime-check', { hostId: host.id })
          if (token !== runToken) return 'gated'
          const runtime = data.runtime || {}
          setPhase('identify', 'complete')
          if (runtime.present) return runtime
          setPhase('deploy', 'active')
          update({
            phase: 'confirm-install',
            confirm: {
              target: targetLabelFor(host),
              version: runtime.version || '',
              installPath: runtime.installPath || '',
              sizeBytes: runtime.sizeBytes ?? null,
              // An older runtime is already deployed: the device shows "needs
              // update" and the flow asks before replacing a working service.
              mode: runtime.outdated ? 'update' : 'install',
              fromVersion: runtime.installedVersion || ''
            }
          })
          this.continuation = { token, host, run: () => this.runPrepareJob(token, host) }
          return 'gated'
        },
        runPrepareJob(token, host) {
          setPhase('deploy', 'active')
          void (async () => {
            const data = await api('POST', '/ssh-remote/hosts/prepare', { hostId: host.id })
            if (token !== runToken) return
            update({ jobId: data.jobId })
            await pollJob(token, data.jobId)
          })().catch((error) => fail(token, error))
        },
        confirmInstall() {
          const pending = this.continuation
          if (!pending || pending.token !== runToken) return
          this.continuation = null
          update({ phase: 'running', confirm: null })
          pending.run()
        },
        cancelInstall() {
          this.continuation = null
          this.reset()
        },
        async startCreate(options = {}) {
          const token = begin('create', options)
          try {
            const host = options.host || null
            if (!host) throw new Error(t('common.hostNotFound'))
            const runtime = await this.gateInstallIfNeeded(token, host)
            if (runtime === 'gated') {
              // The create job includes the runtime install itself.
              this.continuation = {
                token,
                host,
                run: () => {
                  void (async () => {
                    const data = await api('POST', '/ssh-remote/workspaces/create', {
                      hostId: options.hostId,
                      remotePath: options.path,
                      name: options.name || undefined,
                      syncCredentials: options.syncCredentials !== false,
                      createIfMissing: options.createIfMissing !== false
                    })
                    if (token !== runToken) return
                    update({ jobId: data.jobId })
                    await pollJob(token, data.jobId)
                  })().catch((error) => fail(token, error))
                }
              }
              return
            }
            const data = await api('POST', '/ssh-remote/workspaces/create', {
              hostId: options.hostId,
              remotePath: options.path,
              name: options.name || undefined,
              syncCredentials: options.syncCredentials !== false,
              createIfMissing: options.createIfMissing !== false
            })
            if (token !== runToken) return
            update({ jobId: data.jobId })
            await pollJob(token, data.jobId)
          } catch (error) {
            fail(token, error)
          }
        }
      }
    })()

    function useBackgroundFlow() {
      const [snapshot, setSnapshot] = useState(backgroundFlow.snapshot)
      useEffect(() => backgroundFlow.subscribe(() => setSnapshot({ ...backgroundFlow.snapshot })), [])
      return snapshot
    }

    // A single dialog opener is enough: the create dialog lives either in the
    // status panel or in the workspace directory flow, and the shell pill asks
    // whichever one is mounted to reopen it.
    let dialogOpener = null
    let dialogPending = false
    // Set by the pill so the dialog knows it must resume the live background
    // flow instead of starting a fresh form.
    let dialogResumeFlow = false
    function setDialogOpener(opener) {
      if (typeof opener !== 'function') {
        dialogOpener = null
        return () => {}
      }
      const current = opener
      dialogOpener = current
      if (dialogPending) {
        dialogPending = false
        current()
      }
      // A surface that unmounts must not clear an opener registered later by
      // another surface (status panel vs. directory flow).
      return () => {
        if (dialogOpener === current) dialogOpener = null
      }
    }
    function requestRemoteDialog(openPanel) {
      if (dialogOpener) {
        dialogResumeFlow = true
        dialogOpener()
        return true
      }
      if (typeof openPanel !== 'function') {
        dialogResumeFlow = false
        return false
      }
      dialogPending = true
      dialogResumeFlow = true
      openPanel()
      return true
    }

    function JobModal({ jobId, title, onClose, onDone }) {
      const { job, error } = useJob(jobId, onDone)
      const log = job ? job.lines.join('\n') : ''
      const state = job?.state || 'running'
      return h(Modal, {
        title: title || t('job.title'),
        onClose,
        wide: true,
        footer: h('button', {
          type: 'button',
          className: 'rem-btn rem-btn-default',
          onClick: onClose,
          disabled: state === 'running'
        }, t('job.close'))
      },
        h('div', { className: 'rem-conn-title-row' },
          state === 'running' ? h(Spinner, { size: 14 }) : null,
          h('span', null, state === 'running' ? t('job.running') : state === 'succeeded' ? t('job.succeeded') : t('job.failed'))
        ),
        error ? h('div', { className: 'rem-error', style: { marginTop: 12 } }, h(Icon, { name: 'alert', size: 16 }), h('span', null, error)) : null,
        job?.error ? h('div', { className: 'rem-error', style: { marginTop: 12 } }, h(Icon, { name: 'alert', size: 16 }), h('span', null, job.error)) : null,
        h('pre', { className: 'rem-pre' }, log || t('panel.loading')),
        h('div', { style: { marginTop: 10, display: 'flex', gap: 8 } },
          h('button', {
            type: 'button',
            className: 'rem-btn rem-btn-ghost rem-btn-sm',
            // UI-A11Y-10: never touch the clipboard API directly. A rejected call
            // (insecure context, permission denied) used to be an unhandled
            // rejection with no visible result. copyText() (35) tries every
            // clipboard lane and paints the shared aria-live failure notice with
            // common.copyFailed; the catch is the last-resort guard so even a
            // helper-level rejection cannot escape.
            onClick: () => {
              void copyText(log).catch(() => copyFailureNotice())
            }
          }, t('job.copyLog'))
        )
      )
    }

    // A wizard minimized before it started a job (device/settings/directory)
    // is parked here so a reopened dialog continues where it stopped. The shell
    // pill that used to surface it was removed in 0.5.0 (spec B.3), so there is
    // no pill subscriber left; the parked value is still read by the dialog.
    let pausedWizard = null
    const pausedListeners = new Set()
    function setPausedWizard(value) {
      pausedWizard = value
      for (const fn of [...pausedListeners]) {
        try { fn() } catch { /* keep other subscribers alive */ }
      }
    }

    // ── i18n (zh + en pairs) ──────────────────────────────────────────────
    // job.* lives in 10/11/12; this part owns the one sentence the job poller
    // raises itself (a reloaded plugin loses the in-memory job registry).
    Object.assign(DICT.zh, {
      'job.interrupted': '任务已中断（插件可能重新加载过），请重新执行'
    })
    Object.assign(DICT.en, {
      'job.interrupted': 'The task was interrupted (the plugin may have reloaded). Run it again.'
    })
