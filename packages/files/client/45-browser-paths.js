// part: 45-browser-paths -- path intent helpers + backend platform hook (two 62 slices)
// 目录选择器共用的路径上下文与平台判断：62-remote-browser.js 的两段逐字切片，
// 加 80/83/84 需要、但定义在聚合 10/11-i18n 里的 key（见下方 Object.assign 注释）。
// 切片一：62 L13-61（browserPathContext / pathPlatformOf / DICT 扩展 / browserPathIntent）
// 切片二：62 L326-342（backendPlatform / platformListeners / setBackendPlatform / useBackendPlatform）
// ---- verbatim copy below ----
    function browserPathContext(listing, platform) {
      const context = {
        cwd: String(listing?.path || ''),
        homeDir: String(listing?.home || '')
      }
      if (platform === 'win32' || platform === 'posix') context.platform = platform
      return context
    }

    /** `'win32'` / `'posix'` for the Host that owns a local listing, else `''`. */
    function pathPlatformOf(hostPlatform) {
      const value = String(hostPlatform || '').trim()
      if (!value) return ''
      return value === 'win32' ? 'win32' : 'posix'
    }

    Object.assign(DICT.zh, {
      'z.browserFilterEmpty': '没有匹配「{query}」的目录',
      'z.browserFilterGo': '过滤目录',
      'z.browserPathNoCwd': '还没读到当前目录，暂时无法解析相对路径；先列出一个目录再试'
    })
    Object.assign(DICT.en, {
      'z.browserFilterEmpty': 'No folders match "{query}"',
      'z.browserFilterGo': 'Filter folders',
      'z.browserPathNoCwd': 'The current directory is not known yet, so a relative path cannot be resolved. List a directory first.'
    })

    /**
     * Turns whatever is typed in a picker's path box into either a filter query
     * or a directory to list. Part 39 decides which; this only supplies `ctx` and
     * makes sure navigation input is never downgraded to a filter.
     *
     * `~` and absolute input survive even when `ctx` is still empty: both listing
     * endpoints root those themselves (`resolveRemotePath` / `expandLocal`), so the
     * text goes through as typed. A relative path does need `cwd`, which only the
     * current listing knows.
     *
     * @returns {{ kind: string, query: string, target: string, message: string }}
     */
    function browserPathIntent(raw, listing, platform) {
      const context = browserPathContext(listing, platform)
      const { kind, value } = classifyPathInput(raw, context)
      if (kind === 'search') return { kind, query: value, target: '', message: '' }
      const target = resolvePathInput(raw, context)
      if (target) return { kind, query: '', target, message: '' }
      // Filtering by "logs/x" would look like a jump that silently did nothing.
      if (kind === 'relative') return { kind, query: '', target: '', message: t('z.browserPathNoCwd') }
      return { kind, query: '', target: value, message: '' }
    }

    let backendPlatform = ''
    const platformListeners = new Set()
    function setBackendPlatform(value) {
      const next = String(value || '').trim()
      if (!next || next === backendPlatform) return
      backendPlatform = next
      for (const listener of platformListeners) listener()
    }
    function useBackendPlatform() {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => force((value) => value + 1)
        platformListeners.add(listener)
        return () => platformListeners.delete(listener)
      }, [])
      return backendPlatform
    }

    // 拆分包的已知降级：聚合里 backendPlatform 由 90-apply 的 platform 事件推动，
    // 拆分包没有那条通道，所以 setBackendPlatform 无人调用、useBackendPlatform()
    // 永远返回 ''，supportsWsl() 只能退回浏览器 UA 判断。这是拆分包的已知降级，
    // 不是 bug，也不在本包修复范围内。

    // 80-local-folder-browser 用到 62 以外、定义在聚合 10/11-i18n 里的 8 个 z.* key，
    // 逐字取自 lib/client/10-i18n-zh.js / 11-i18n-en.js（不是重写）。
    Object.assign(DICT.zh, {
      'z.browserGo': '跳转',
      'z.browserShowHidden': '显示隐藏目录',
      'z.browserHideHidden': '收起隐藏目录',
      'z.browserNoSubdirs': '无子目录',
      'z.browserLoading': '加载中...',
      'z.browserParent': '..',
      'z.folder.pathPlaceholder': '输入路径',
      'z.folder.errorUnavailable': '无法打开此目录，请检查目录是否存在以及是否有访问权限，或选择其他目录。'
    })
    Object.assign(DICT.en, {
      'z.browserGo': 'Go',
      'z.browserShowHidden': 'Show hidden folders',
      'z.browserHideHidden': 'Hide hidden folders',
      'z.browserNoSubdirs': 'No subfolders',
      'z.browserLoading': 'Loading...',
      'z.browserParent': '..',
      'z.folder.pathPlaceholder': 'Enter a path',
      'z.folder.errorUnavailable': 'Could not open this folder. Check that it exists and is accessible, or choose another folder.'
    })

    // 83/84 还用到 9 个定义在聚合 10/11-i18n 里的通用 key；同样逐字取自那两份文件。
    // 拆分包没有单独的 i18n 分片（规格 §3 把缺的 key 归到「缺口补丁」），
    // 所以和上面的 z.* 一起落在本分片，保证 zh/en 成对、不碰 10-locale.js。
    Object.assign(DICT.zh, {
      'api.timeout': '请求超时，请检查设备连接',
      'common.cancel': '取消',
      'common.loading': '加载中…',
      'common.save': '保存',
      'files.binary': '无法预览二进制文件',
      'files.empty': '空目录',
      'files.failed': '无法加载此目录',
      'files.retry': '重试',
      'files.truncated': '文件较大，仅显示开头部分'
    })
    Object.assign(DICT.en, {
      'api.timeout': 'Request timed out; check the device connection',
      'common.cancel': 'Cancel',
      'common.loading': 'Loading…',
      'common.save': 'Save',
      'files.binary': 'Could not preview a binary file',
      'files.empty': 'Empty folder',
      'files.failed': 'Could not load this folder',
      'files.retry': 'Retry',
      'files.truncated': 'Large file; showing the beginning only'
    })
