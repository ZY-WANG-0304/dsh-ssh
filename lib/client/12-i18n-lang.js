// part: 12-i18n-lang -- language selection (readLang/setLang) and t()
    const LANG_KEY = 'dsh-ssh-remote.lang'
    /** BCP-47-ish tag → supported plugin language. Anything not Chinese falls back to en. */
    function normalizeLang(tag) {
      return String(tag || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
    }
    /** The language the user explicitly picked earlier, or '' when never picked. */
    function savedLang() {
      try {
        const saved = window.localStorage.getItem(LANG_KEY)
        if (saved === 'zh' || saved === 'en') return saved
      } catch {
        // localStorage can be unavailable (private mode / locked profile): fall back to navigator
      }
      return ''
    }
    /** Effective plugin language: explicit choice first, then navigator.language. */
    function readLang() {
      return savedLang() || normalizeLang(navigator.language)
    }
    let LANG = readLang()
    /** Only entry point for "which language is the plugin UI in" — always one of 'zh' | 'en'. */
    function currentLang() {
      return LANG
    }
    /** true on the English UI. Error copy/hints must branch on this, not on documentElement.lang. */
    function isEnglishUi() {
      return LANG === 'en'
    }
    function setLang(next) {
      LANG = next === 'en' ? 'en' : 'zh'
      try {
        window.localStorage.setItem(LANG_KEY, LANG)
      } catch {
        // ignore
      }
      window.location.reload()
    }
    function t(key, vars) {
      const dict = DICT[LANG] || DICT.en
      let text = dict[key] ?? DICT.en[key] ?? key
      if (vars) {
        for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value))
      }
      return text
    }
