// part: 80-local-browser -- local folder browser fallback (80 verbatim)
// 本机目录选择器（Host 没有系统目录选择器时的兜底）。逐字来自聚合
// lib/client/80-local-folder-browser.js；依赖 45 的 browserPathIntent /
// pathPlatformOf / useBackendPlatform、20 的 api、25 的 errorMessage、15 的 Icon。
// ---- verbatim copy below ----
    // ── Local folder browser (fallback when the Host has no OS chooser) ─────
    // Reuses the folder-modal frame of `RemoteBrowser`; only the listing endpoint
    // differs, so both picking surfaces stay visually identical. The path box
    // follows the same rule as the remote one (part 39): a path navigates, a
    // plain word filters the listing already open.
    function LocalBrowser({ value, onChange }) {
      const hostPlatform = useBackendPlatform()
      const [listing, setListing] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [draft, setDraft] = useState(value || '')
      const [query, setQuery] = useState('')
      const [notice, setNotice] = useState('')
      const [showHidden, setShowHidden] = useState(false)
      const load = useCallback(async (path) => {
        setLoading(true); setError(''); setQuery(''); setNotice('')
        try {
          const data = await api('GET', `/ssh-remote/local/list?path=${encodeURIComponent(path || '')}`)
          setListing(data)
          setDraft(data.path || '')
          onChange(data.path || '')
        } catch (err) {
          setError(errorMessage(err))
        } finally {
          setLoading(false)
        }
      }, [])
      useEffect(() => { void load(value || '') }, [])

      // `platform` is the Host that owns this listing -- the local OS the paths
      // are written on, which a browser UA string cannot be trusted to name.
      const submit = (raw) => {
        const intent = browserPathIntent(raw, listing, pathPlatformOf(hostPlatform))
        if (intent.kind === 'search') {
          setNotice('')
          setQuery(intent.query)
          return
        }
        if (!intent.target) { setNotice(intent.message); return }
        void load(intent.target)
      }

      const needle = query.toLowerCase()
      const entries = (listing?.entries || [])
        .filter((entry) => entry.dir && (showHidden || !entry.hidden))
        .filter((entry) => !needle || entry.name.toLowerCase().includes(needle))

      const goLabel = browserPathIntent(draft, listing, pathPlatformOf(hostPlatform)).kind === 'search'
        ? t('z.browserFilterGo')
        : t('z.browserGo')

      return h('div', { className: 'rem-browser' },
        h('div', { className: 'rem-browser-form' },
          h('input', {
            className: 'rem-input mono',
            value: draft,
            placeholder: t('z.folder.pathPlaceholder'),
            'aria-label': t('z.folder.pathPlaceholder'),
            spellCheck: false,
            onChange: (event) => setDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              submit(draft)
            }
          }),
          h('div', { className: 'rem-browser-actions' },
            h('button', {
              type: 'button',
              className: 'rem-btn rem-btn-secondary',
              disabled: loading || !draft.trim(),
              onClick: () => submit(draft)
            }, goLabel),
            h('button', {
              type: 'button',
              className: `rem-btn ${showHidden ? 'rem-btn-secondary' : 'rem-btn-ghost'}`,
              'aria-pressed': showHidden ? 'true' : 'false',
              onClick: () => setShowHidden((old) => !old)
            }, showHidden ? t('z.browserHideHidden') : t('z.browserShowHidden'))
          )
        ),
        error ? h('div', { className: 'rem-browser-error' }, t('z.folder.errorUnavailable')) : null,
        notice ? h('div', { className: 'rem-browser-error', role: 'alert' }, notice) : null,
        h('div', { className: 'rem-browser-list' },
          listing?.parent ? h('button', { type: 'button', className: 'rem-browser-row rem-browser-up', onClick: () => void load(listing.parent) },
            h(Icon, { name: 'folder', size: 16 }),
            h('span', null, t('z.browserParent'))
          ) : null,
          loading ? h('div', { className: 'rem-browser-empty' }, t('z.browserLoading')) : null,
          !loading && entries.length === 0
            ? h('div', { className: 'rem-browser-empty' }, query ? t('z.browserFilterEmpty', { query }) : t('z.browserNoSubdirs'))
            : null,
          entries.map((entry) => h('button', {
            key: entry.path,
            type: 'button',
            className: 'rem-browser-row',
            onClick: () => void load(entry.path)
          },
            h(Icon, { name: 'folder', size: 16 }),
            h('span', null, entry.name)
          ))
        )
      )
    }
