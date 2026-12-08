// part: 12-i18n-lang -- language selection (host-follow + plugin override) and t()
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
    /**
     * 0.6.0 W7c U-06: the DSH host UI language.
     *
     * The host locale plugin (`@deepseek-ai/dsh-client-locale`, client half)
     * mirrors its active locale onto the standard public `<html lang>` attribute
     * through `syncDocumentLanguage()` — `zh-CN` for Chinese, the active locale
     * id otherwise — during activation and on every language switch. DSH's own
     * client packages read that attribute for language decisions
     * (`dsh-client-ui-tool`, `dsh-experimental-liveshare`), so it is the public,
     * update-in-place host signal available to a plugin bundle. The live
     * `ctx.locale` service cannot be used from this file: it is a cordis client
     * service reachable only from `apply(ctx)`, while `12` is a plain client
     * part (and requiring the locale MODULE gives the plugin definition, not
     * the service).
     *
     * @returns 'zh' | 'en' for a readable host tag, or '' when there is no
     *   browser document / no readable `<html lang>` (non-browser runs, tests,
     *   hosts that do not ship the locale plugin).
     */
    function hostLang() {
      try {
        if (typeof document === 'undefined' || document === null) return ''
        const tag = document.documentElement && document.documentElement.lang
        if (typeof tag === 'string' && tag.trim() !== '') return normalizeLang(tag)
      } catch {
        // A document whose lang attribute cannot be read (locked-down embedder,
        // test double) must not break language selection.
      }
      return ''
    }
    // The explicit choice changes only through setLangMode() (and then the page
    // reloads), so read it once: the lookup path itself only re-reads the live
    // host tag, which DSH switches in place.
    let SAVED_LANG = savedLang()
    /**
     * Effective plugin language, resolved at every call: the plugin's explicit
     * choice first, then the DSH host UI language, then navigator.language.
     * @returns 'zh' | 'en'.
     */
    function readLang() {
      return SAVED_LANG || hostLang() || normalizeLang(typeof navigator === 'undefined' ? '' : navigator.language)
    }
    let LANG = readLang()
    /** The plugin's stored choice: 'zh' | 'en', or 'follow' for the DSH UI language. */
    function langMode() {
      return SAVED_LANG || 'follow'
    }
    /** Only entry point for "which language is the plugin UI in" — always one of 'zh' | 'en'. */
    function currentLang() {
      return readLang()
    }
    /** true on the English UI. Error copy/hints must branch on this, not on documentElement.lang. */
    function isEnglishUi() {
      return currentLang() === 'en'
    }
    /**
     * Store the plugin language choice and make it visible.
     *
     * 'follow' removes the override (the plugin follows the DSH UI language);
     * 'zh'/'en' pin the plugin regardless of the host. The page reloads only
     * when the visible language actually changes, because already-mounted
     * plugin surfaces outside the settings slot keep their previous render until
     * the next reload. The DSH locale switch itself needs no reload: slot
     * outlets re-render on the host locale revision and every lookup below
     * re-reads the live host language.
     * @param mode - 'follow' | 'zh' | 'en'; anything else is treated as 'follow'.
     */
    function setLangMode(mode) {
      const next = mode === 'zh' || mode === 'en' ? mode : 'follow'
      const before = currentLang()
      try {
        if (next === 'follow') window.localStorage.removeItem(LANG_KEY)
        else window.localStorage.setItem(LANG_KEY, next)
        SAVED_LANG = next === 'follow' ? '' : next
      } catch {
        // Unavailable storage means the override cannot persist: stay on the
        // host language rather than pretending the choice was saved.
        SAVED_LANG = savedLang()
      }
      if (currentLang() !== before) window.location.reload()
    }
    function setLang(next) {
      setLangMode(next === 'en' ? 'en' : 'zh')
    }
    function t(key, vars) {
      const dict = DICT[LANG] || DICT.en
      let text = dict[key] ?? DICT.en[key] ?? key
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          // Substitute through a function, not a replacement string: in a
          // replacement string `$&`, `$'`, `` $` `` and `$$` are patterns that
          // echo parts of the match, so a user value containing them (a search
          // query, a path, a host name) would print mangled text. A function's
          // return value is inserted literally. Missing names keep their
          // `{name}` placeholder: the loop only visits the names `vars` has.
          text = text.replaceAll(`{${name}}`, () => String(value))
        }
      }
      return text
    }
    // U-06: the function body above must stay byte-identical to the
    // split-package copies (the W7c F-03 parity gate slices it out and compares),
    // so the live host-language refresh rides this wrapper instead of editing
    // `t()`: every lookup re-resolves `LANG` before handing off.
    const tLookup = t
    t = (key, vars) => {
      LANG = readLang()
      return tLookup(key, vars)
    }
