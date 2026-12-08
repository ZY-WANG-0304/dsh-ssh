// part: 10-locale -- terminal-only i18n dictionary and t()
    // ── terminal-only locale ───────────────────────────────────────────────
    // The split package owns its dictionary: it never reads the aggregate
    // client's DICT. The language choice is still the user's existing one, so
    // this part reads the SAME localStorage key and applies the same
    // `navigator.language` fallback as the aggregate client (12-i18n-lang).
    // The `terminal.*` keys and their text are byte-identical to the
    // aggregate 61-terminal-tab.js lines 12-48.
    const LANG_KEY = 'dsh-ssh-remote.lang'

    const TERMINAL_DICT = {
      zh: {
        'terminal.title': '终端',
        'terminal.connecting': '正在连接终端…',
        'terminal.dead': '远端进程已结束（exit {code}）',
        'terminal.deadUnknown': '远端进程已结束',
        'terminal.closed': '会话已结束',
        'terminal.reconnecting': '连接中断，正在重连…',
        'terminal.lost': '连接已断开，会话无法恢复',
        'terminal.waiting': '等待刷新',
        'terminal.reopen': '重新打开',
        'terminal.retryNow': '立即重试',
        'terminal.copy': '复制',
        'terminal.paste': '粘贴',
        'terminal.clear': '清屏',
        'terminal.invalidAddress': '终端地址无效',
        'terminal.limit': '终端数量已达上限',
        'terminal.offline': '无法连接设备',
        'terminal.openFailed': '无法打开终端'
      },
      en: {
        'terminal.title': 'Terminal',
        'terminal.connecting': 'Connecting terminal…',
        'terminal.dead': 'Remote process ended (exit {code})',
        'terminal.deadUnknown': 'Remote process ended',
        'terminal.closed': 'Session ended',
        'terminal.reconnecting': 'Connection lost, reconnecting…',
        'terminal.lost': 'Connection lost; the session cannot be restored',
        'terminal.waiting': 'Waiting to refresh',
        'terminal.reopen': 'Reopen',
        'terminal.retryNow': 'Retry now',
        'terminal.copy': 'Copy',
        'terminal.paste': 'Paste',
        'terminal.clear': 'Clear',
        'terminal.invalidAddress': 'Invalid terminal address',
        'terminal.limit': 'Terminal limit reached',
        'terminal.offline': 'Could not reach the device',
        'terminal.openFailed': 'Could not open the terminal'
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
      const dict = TERMINAL_DICT[LANG] || TERMINAL_DICT.en
      let text = dict[key] ?? TERMINAL_DICT.en[key] ?? key
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          // Substitute through a function, not a replacement string: in a
          // replacement string `$&`, `$'`, `` $` `` and `$$` are patterns that
          // echo parts of the match, so a user value containing them (a path,
          // a host name) would print mangled text. A function's return value is
          // inserted literally. Missing names keep their `{name}` placeholder:
          // the loop only visits the names `vars` has. Keep this identical to
          // the aggregate `12-i18n-lang.js` t() (parity gate in
          // test/0.6.0-w7c-split-client-parity.test.mjs).
          text = text.replaceAll(`{${name}}`, () => String(value))
        }
      }
      return text
    }
