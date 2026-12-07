// part: 10-locale -- files-only i18n dictionary (DICT) and t()
    // ── files-only locale ──────────────────────────────────────────────────
    // The split package owns its dictionary: it never reads the aggregate
    // client's DICT. The language choice is still the user's existing one, so
    // this part reads the SAME localStorage key and applies the same
    // `navigator.language` fallback as the aggregate client (10/11/12-i18n-*).
    //
    // The dictionary variable MUST stay named `DICT`: S4's copied 83/84 parts
    // extend it at their top with `Object.assign(DICT.zh, {…})` /
    // `Object.assign(DICT.en, {…})`, exactly like the aggregate parts do. Renaming
    // it, or making it a plain object of strings, breaks that copy verbatim.
    //
    // The `common.*` keys below are the ones the copied 15-atoms use
    // (copy/close/retry/unknownError + the fmtRelative count phrases); their text
    // is byte-identical to lib/client/35-ui-primitives.js and 10/11-i18n-*.
    const LANG_KEY = 'dsh-ssh-remote.lang'

    const DICT = {
      zh: {
        'files.title': '文件',
        'files.loading': '正在加载…',
        'files.previewTitle': '文件预览',
        'common.close': '关闭',
        'common.copy': '复制',
        'common.copied': '已复制',
        'common.retry': '重试',
        'common.unknownError': '未知错误',
        'common.justNow': '刚刚',
        'common.minutesAgo': '{count} 分钟前',
        'common.hoursAgo': '{count} 小时前',
        'common.daysAgo': '{count} 天前',
        'common.monthsAgo': '{count} 个月前',
        'common.yearsAgo': '{count} 年前'
      },
      en: {
        'files.title': 'Files',
        'files.loading': 'Loading…',
        'files.previewTitle': 'File preview',
        'common.close': 'Close',
        'common.copy': 'Copy',
        'common.copied': 'Copied',
        'common.retry': 'Retry',
        'common.unknownError': 'Unknown error',
        'common.justNow': 'Just now',
        'common.minutesAgo': '{count} min ago',
        'common.hoursAgo': '{count} hr ago',
        'common.daysAgo': '{count} d ago',
        'common.monthsAgo': '{count} mo ago',
        'common.yearsAgo': '{count} yr ago'
      }
    }

    function readLang() {
      try {
        const saved = window.localStorage.getItem(LANG_KEY)
        if (saved === 'zh' || saved === 'en') return saved
      } catch {
        // localStorage can be unavailable (sandboxed frame): use the navigator
      }
      return String(navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
    }

    let LANG = readLang()

    function t(key, vars) {
      const dict = DICT[LANG] || DICT.en
      let text = dict[key] ?? DICT.en[key] ?? key
      if (vars) {
        for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value))
      }
      return text
    }
