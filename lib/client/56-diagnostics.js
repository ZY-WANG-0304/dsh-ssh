// part: 56-diagnostics -- one report: environment checks, service, logs
    // ── 诊断 ────────────────────────────────────────────────────────────────
    // "为什么连不上" answered in one place: the same preflight the wizard runs,
    // the deployed runtime, the service state and the tail of the service log —
    // read-only, no restart, no install.
    // i18n-05: the base dictionary still calls it 主机指纹; terminology.md says a
    // security prompt must spell out 主机密钥指纹 so it is never mistaken for a
    // device fingerprint. 10/11 are frozen, so the owning part overrides it.
    Object.assign(DICT.zh, {
      'diag.hostKey': '主机密钥指纹',
      // Same rule for the wizard's trust prompt (rendered by 69-dialog-body):
      // trusting a host key must name 主机密钥指纹 instead of the ambiguous 主机指纹.
      'z.hostKeyTrust': '信任新的主机密钥指纹',
      'diag.copyFailed': '复制失败：请手动选中报告内容复制，或换一个允许剪贴板的环境。'
    })
    Object.assign(DICT.en, {
      'diag.hostKey': 'Host key fingerprint',
      'z.hostKeyTrust': 'Trust the new host key fingerprint',
      'diag.copyFailed': 'Could not copy; select the report and copy it manually, or use an environment that allows clipboard access.'
    })
    const DIAG_STATE_LABEL = {
      ok: 'diag.state.ok',
      warn: 'diag.state.warn',
      error: 'diag.state.error',
      skip: 'diag.state.skip'
    }

    // Check rows arrive with Chinese and English copy; the panel follows the
    // language the user picked, and falls back to whichever half exists.
    function checkText(row, field) {
      // U-06/C2 (W7d): resolve the language through the single source of truth.
      // The captured `LANG` variable is only refreshed inside `t()`, so after an
      // in-page host-language switch this surface could render the previous
      // language until some unrelated lookup happened first.
      if (isEnglishUi()) return row[`${field}En`] || row[field] || ''
      return row[field] || row[`${field}En`] || ''
    }

    // One row shape for environment checks: the wizard lists them before a
    // deploy, the diagnostics panel lists the same cached result. `stateLabel`
    // adds the trailing 正常/警告 chip the panel uses, which the narrow wizard
    // column has no room for.
    function CheckList({ checks, stateLabel = false, testid = null }) {
      return h('ul', { className: 'rem-diag-checks', ...(testid ? { 'data-testid': testid } : {}) },
        checks.map((check) => h('li', { key: check.id, className: `rem-diag-check is-${check.state}` },
          h(Icon, {
            name: check.state === 'ok' ? 'check' : check.state === 'warn' ? 'info' : check.state === 'skip' ? 'minus' : 'alert',
            size: 14
          }),
          h('span', { className: 'rem-diag-check-main' },
            h('span', { className: 'rem-diag-check-title' }, checkText(check, 'title') || check.id),
            checkText(check, 'detail') ? h('span', { className: 'rem-diag-check-detail' }, checkText(check, 'detail')) : null,
            checkText(check, 'hint') ? h('span', { className: 'rem-diag-check-hint' }, checkText(check, 'hint')) : null
          ),
          stateLabel
            ? h('span', { className: 'rem-diag-check-state' }, t(DIAG_STATE_LABEL[check.state] || 'diag.state.skip'))
            : null
        ))
      )
    }

    function DiagnosticsDialog({ host, onClose }) {
      const [state, setState] = useState({ phase: 'loading', data: null, error: '', errorStage: '', errorAction: '', retryable: true, copied: false, copyError: '' })
      const load = async () => {
        setState({ phase: 'loading', data: null, error: '', errorStage: '', errorAction: '', retryable: true, copied: false, copyError: '' })
        try {
          const data = await api('GET', `/ssh-remote/diagnostics?id=${encodeURIComponent(host.id)}`)
          setState({ phase: 'ready', data: data.diagnostics, error: '', errorStage: '', errorAction: '', retryable: true, copied: false, copyError: '' })
        } catch (error) {
          setState({
            phase: 'failed',
            data: null,
            error: errorMessage(error),
            errorStage: errorStageOf(error),
            errorAction: errorActionOf(error),
            retryable: error?.retryable !== false,
            copied: false,
            copyError: ''
          })
        }
      }
      useEffect(() => { void load() }, [host.id])

      // UI-A11Y-10: a clipboard permission/insecure-context failure used to be
      // swallowed. The copy primitive returns a boolean; `silent` keeps its own
      // notice off so this dialog owns the single message shown below.
      const copy = async () => {
        if (!state.data) return
        const report = [state.data]
        const text = JSON.stringify(report, null, 2)
        let ok = false
        try {
          ok = typeof copyText === 'function' ? await copyText(text, { silent: true }) : false
        } catch (error) {
          ok = false
        }
        setState((old) => ({ ...old, copied: ok, copyError: ok ? '' : t('diag.copyFailed') }))
      }

      const body = (() => {
        if (state.phase === 'loading') {
          return h('div', { className: 'rem-diag-loading', role: 'status', 'aria-busy': 'true' },
            h(Spinner, { size: 16 }),
            h('span', null, t('diag.running'))
          )
        }
        if (state.phase === 'failed') {
          // Same error row as the panel: human message, the stage it happened
          // in when the Host sent one (spec T), and the next action.
          return h(ErrorRow, {
            message: state.error || t('common.unknownError'),
            detail: errorDetailOf({ stage: state.errorStage, action: state.errorAction }),
            onRetry: state.retryable === false ? null : () => void load()
          })
        }
        const data = state.data
        const checks = data.preflight?.checks || []
        const failed = checks.filter((row) => row.state === 'error')
        const warned = checks.filter((row) => row.state === 'warn')
        const target = data.workspace || null
        return h(React.Fragment, null,
          h('div', { className: `rem-diag-verdict is-${failed.length ? 'error' : warned.length ? 'warn' : 'ok'}` },
            h(Icon, { name: failed.length ? 'alert' : warned.length ? 'info' : 'check', size: 15 }),
            h('span', null, failed.length
              ? t('diag.verdictBlocked', { count: failed.length })
              : warned.length
                ? t('diag.verdictWarn', { count: warned.length })
                : t('diag.verdictOk'))
          ),
          h('section', { className: 'rem-diag-section' },
            h('h3', { className: 'rem-diag-title' }, t('diag.environment')),
            h(CheckList, { checks, stateLabel: true })
          ),
          h('section', { className: 'rem-diag-section' },
            h('h3', { className: 'rem-diag-title' }, t('diag.runtime')),
            h('dl', { className: 'rem-diag-grid' },
              h('dt', null, t('diag.localTarget')),
              h('dd', null, `${data.target?.version || '—'} · Node ≥ ${data.target?.nodeMinimum || '—'}`),
              h('dt', null, t('diag.remoteTarget')),
              h('dd', null, target ? target.remotePath : t('diag.noWorkspace')),
              h('dt', null, t('diag.service')),
              h('dd', null, data.status
                ? `${data.status.active ? t('diag.serviceActive') : t('diag.serviceStopped')}${data.status.httpStatus ? ` · HTTP ${data.status.httpStatus}` : ''}${data.status.pid ? ` · PID ${data.status.pid}` : ''}`
                : '—'),
              h('dt', null, t('diag.hostKey')),
              h('dd', null, data.hostKey?.fingerprint || t('diag.hostKeyUnknown'))
            )
          ),
          data.logs?.length
            ? h('section', { className: 'rem-diag-section' },
                h('h3', { className: 'rem-diag-title' }, t('diag.logs')),
                h('pre', { className: 'rem-diag-log' }, data.logs.join('\n'))
              )
            : null
        )
      })()

      return h(Modal, {
        title: t('diag.title'),
        wide: true,
        onClose,
        footer: h('div', { className: 'rem-diag-foot' },
          // A live region that exists from the first render, so a later failure
          // is announced instead of arriving in a freshly inserted node.
          h('span', { className: 'sshR-caption', role: 'status', 'aria-live': 'polite' }, state.copyError),
          h('div', { className: 'rem-diag-foot-right' },
            h('button', {
              type: 'button',
              className: 'rem-btn rem-btn-outline',
              disabled: state.phase === 'loading',
              onClick: () => void load()
            }, h(Icon, { name: 'rotate', size: 14 }), t('diag.rerun')),
            h('button', {
              type: 'button',
              className: 'rem-btn rem-btn-outline',
              disabled: !state.data,
              onClick: () => void copy()
            }, h(Icon, { name: 'copy', size: 14 }), state.copied ? t('diag.copied') : t('diag.copy')),
            h('button', { type: 'button', className: 'rem-btn rem-btn-default', onClick: onClose }, t('common.close'))
          )
        )
      },
        h('p', { className: 'rem-diag-lead' }, t('diag.lead', { device: host.name || host.host || host.id })),
        body
      )
    }