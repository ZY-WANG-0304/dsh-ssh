// part: 25-formatters -- byte/relative formatters + visibility hook + error text (verbatim from 35)
//
// 逐字来自 lib/client/35-ui-primitives.js：
//   fmtBytes             35-ui-primitives.js:L1091-1099
//   fmtRelative          35-ui-primitives.js:L1114-1132
//   useVisibility        35-ui-primitives.js:L1169-1177
//   errorMessage         35-ui-primitives.js:L1179-1181
//
// 不要从 84-remote-files.js 抠 shortSha / saveBlobDownload / base64Bytes / localizedHint：
// S4 原样搬 84 时它们会随 84 一起进来，这里重复定义会冲突（const 重复 = SyntaxError，
// function 重复 = 后者静默覆盖）。fmtBytes/fmtRelative 在 35 里就存在，故从 35 取。

    function fmtBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes <= 0) return '—'
      if (DshUI && typeof DshUI.fileSizeText === 'function') return DshUI.fileSizeText(bytes)
      // 1024-based steps, so the honest unit names are KiB/MiB/GiB: the transfer
      // queue already prints those (83-transfers), and one size must not read as
      // two different numbers in the health card and the transfer row.
      const units = ['B', 'KiB', 'MiB', 'GiB']
      let value = bytes
      let index = 0
      while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1 }
      return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index]}`
    }

    function fmtRelative(iso) {
      const time = typeof iso === 'number' ? iso : Date.parse(String(iso || ''))
      if (!Number.isFinite(time)) return ''
      const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000))
      if (seconds < 60) return t('common.justNow')
      if (DshUI && typeof DshUI.relativeTime === 'function') {
        const bucket = DshUI.relativeTime(time, Date.now())
        if (bucket && bucket.unit === 'minutes') return t('common.minutesAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'hours') return t('common.hoursAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'days') return t('common.daysAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'months') return t('common.monthsAgo', { count: bucket.n })
        if (bucket && bucket.unit === 'years') return t('common.yearsAgo', { count: bucket.n })
      }
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return t('common.minutesAgo', { count: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('common.hoursAgo', { count: hours })
      return t('common.daysAgo', { count: Math.floor(hours / 24) })
    }

    function useVisibility() {
      const [visible, setVisible] = useState(() => typeof document === 'undefined' ? true : document.visibilityState !== 'hidden')
      useEffect(() => {
        const sync = () => setVisible(document.visibilityState !== 'hidden')
        document.addEventListener('visibilitychange', sync)
        return () => document.removeEventListener('visibilitychange', sync)
      }, [])
      return visible
    }

    function errorMessage(error) {
      return String((error && error.message) || error || t('common.unknownError'))
    }
