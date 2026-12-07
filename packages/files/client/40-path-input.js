// part: 40-path-input -- path input classification shared by both directory pickers
// 路径输入分类：判定路径框里的一次输入是「跳转」还是「过滤」。
// 逐字来自聚合 lib/client/39-path-input.js（整文件，纯逻辑、零本地依赖）；
// 80-local-browser 与 83/84 的目录选择器共用这一份规则。
// ---- verbatim copy below ----
    // ── Path input classification (shared by both directory pickers) ────────
    // A picker's path box receives three kinds of navigation input (absolute
    // path, `~` home path, path relative to the current listing) and one kind of
    // query, which must filter the listing instead of navigating. The two
    // pickers used to guess differently, so the same keystrokes jumped in one
    // box and filtered in the other. These two pure helpers are the single rule:
    //
    //   classifyPathInput(raw, ctx) -> { kind, value }
    //   resolvePathInput(raw, ctx)  -> absolute path, or '' for a query
    //
    // `kind` is 'absolute' | 'home' | 'relative' | 'search'; `value` is the
    // trimmed input ('' when the box is blank). The caller navigates for the
    // first three kinds and filters for 'search'. `ctx` is
    // `{ platform, cwd, homeDir }`, where `platform` is 'win32' or 'posix' and is
    // inferred from the input itself when absent. Both helpers are pure: no
    // page state, no timers, no side effects.

    /** Trimmed text of a raw path-box value; blank stays `''`. */
    function pathInputTrim(raw) {
      return String(raw ?? '').trim()
    }

    /** True when the text carries a `/` or `\` separator. */
    function pathInputHasSeparator(value) {
      return value.includes('/') || value.includes('\\')
    }

    /** `C:\` / `C:/` — a drive letter must be followed by a separator. */
    function pathInputIsDriveAbsolute(value) {
      return /^[A-Za-z]:[\\/]/u.test(value)
    }

    /** `\\server\share` — two leading backslashes and a server name. */
    function pathInputIsUnc(value) {
      return /^\\\\[^\\/]/u.test(value)
    }

    /** True when the text is already rooted (POSIX root, drive or UNC). */
    function pathInputLooksAbsolute(value) {
      return value.startsWith('/') || pathInputIsDriveAbsolute(value) || pathInputIsUnc(value)
    }

    /** `~`, `~/x`, `~\x`. `~user` is not a home path here. */
    function pathInputLooksHome(value) {
      return value === '~' || value.startsWith('~/') || value.startsWith('~\\')
    }

    /** Explicit `.`/`..`, a `./ ../ .\ ..\` prefix, or any inner separator. */
    function pathInputLooksRelative(value) {
      if (value === '.' || value === '..') return true
      if (/^\.\.?[\\/]/u.test(value)) return true
      return pathInputHasSeparator(value)
    }

    function classifyPathInput(raw, ctx) {
      const value = pathInputTrim(raw)
      if (!value) return { kind: 'search', value: '' }
      if (pathInputLooksAbsolute(value)) return { kind: 'absolute', value }
      if (pathInputLooksHome(value)) return { kind: 'home', value }
      if (pathInputLooksRelative(value)) return { kind: 'relative', value }
      return { kind: 'search', value }
    }

    /** True when the text is written the Windows way (drive, UNC or `\`). */
    function pathInputLooksWindows(value) {
      return pathInputIsDriveAbsolute(value) || pathInputIsUnc(value) || value.includes('\\')
    }

    /** `ctx.platform` when it names a style, otherwise inferred from the text. */
    function pathInputPlatform(value, ctx) {
      const declared = ctx?.platform
      if (declared === 'win32' || declared === 'posix') return declared
      return pathInputLooksWindows(value) ? 'win32' : 'posix'
    }

    /** Separator used when a resolved path is written back out. */
    function pathInputStyleSeparator(value, platform) {
      if (platform !== 'win32') return '/'
      const back = value.indexOf('\\')
      const forward = value.indexOf('/')
      if (back === -1 && forward === -1) return '\\'
      if (back === -1) return '/'
      if (forward === -1) return '\\'
      return back < forward ? '\\' : '/'
    }

    /**
     * Splits a path on `/` and `\` alike; `.` and empty runs are dropped. Both
     * separators count in both styles: a typed `\` while a posix listing is open
     * means "directory" to the person typing, and no mount holds a file whose
     * name contains a backslash, so joining is the only useful reading.
     */
    function pathInputSegments(text) {
      return text.split(/[\\/]+/u).filter((segment) => segment && segment !== '.')
    }

    /**
     * Splits a root off the text: `{ root, rest }`. `root` is `/`, `C:` or
     * `\\server\share`; it stays empty for an unrooted text. The root keeps the
     * case the user typed -- only the shape is recognised, never rewritten.
     */
    function pathInputSplitRoot(text, platform) {
      if (platform === 'win32') {
        const unc = /^\\\\([^\\/]+)(?:[\\/]+([^\\/]+))?/u.exec(text)
        if (unc) {
          const root = unc[2] ? `\\\\${unc[1]}\\${unc[2]}` : `\\\\${unc[1]}`
          return { root, rest: text.slice(unc[0].length) }
        }
        const drive = /^([A-Za-z]):/u.exec(text)
        if (drive) return { root: `${drive[1]}:`, rest: text.slice(2) }
        return { root: '', rest: text }
      }
      if (text.startsWith('/')) return { root: '/', rest: text.replace(/^\/+/u, '') }
      return { root: '', rest: text }
    }

    /**
     * Applies `more` segments on top of `base`: `.` is dropped, `..` pops the
     * previous segment, and a `..` with nothing left to pop is dropped, so a
     * path can never climb above its root.
     */
    function pathInputReduce(base, more) {
      const out = base.slice()
      for (const segment of more) {
        if (!segment || segment === '.') continue
        if (segment === '..') {
          if (out.length > 0) out.pop()
          continue
        }
        out.push(segment)
      }
      return out
    }

    /**
     * Writes root + segments back out with one separator style. A drive root
     * keeps its separator even when nothing follows (`C:\` is a directory); a
     * UNC root does not (`\\server\share` is a directory on its own).
     */
    function pathInputJoin(root, segments, sep) {
      const body = segments.join(sep)
      if (!root) return body
      if (root === '/') return `/${body}`
      if (!body) return /^[A-Za-z]:$/u.test(root) ? `${root}${sep}` : root
      return `${root}${sep}${body}`
    }

    /** Collapses `.` / `..` in one path without touching which style it uses. */
    function pathInputNormalize(text, platform) {
      const trimmed = pathInputTrim(text)
      if (!trimmed) return ''
      const { root, rest } = pathInputSplitRoot(trimmed, platform)
      return pathInputJoin(
        root,
        pathInputReduce([], pathInputSegments(rest)),
        pathInputStyleSeparator(trimmed, platform)
      )
    }

    /** Resolves `extra` against the absolute `base`, clamped at the root. */
    function pathInputCombine(base, extra, platform) {
      const baseText = pathInputTrim(base)
      if (!baseText) return ''
      const { root, rest } = pathInputSplitRoot(baseText, platform)
      const sep = pathInputStyleSeparator(baseText, platform)
      const segments = pathInputReduce(
        pathInputReduce([], pathInputSegments(rest)),
        pathInputSegments(pathInputTrim(extra))
      )
      return pathInputJoin(root, segments, sep)
    }

    /**
     * Absolute path for a navigation input, or `''` for a query (and for a
     * navigation input that cannot be rooted because `ctx` lacks `cwd`/`homeDir`).
     * An absolute input carries its own style, so it is read as typed; `~` and
     * relative inputs inherit the style of the `homeDir` / `cwd` they land in.
     */
    function resolvePathInput(raw, ctx) {
      const context = ctx || {}
      const { kind, value } = classifyPathInput(raw, context)
      if (kind === 'search') return ''
      if (kind === 'absolute') {
        return pathInputNormalize(value, pathInputLooksWindows(value) ? 'win32' : 'posix')
      }
      if (kind === 'home') {
        const home = pathInputTrim(context.homeDir)
        if (!home) return ''
        const platform = pathInputPlatform(home, context)
        const rest = value.slice(1).replace(/^[\\/]+/u, '')
        if (!rest) return pathInputNormalize(home, platform)
        return pathInputCombine(home, rest, platform)
      }
      const cwd = pathInputTrim(context.cwd)
      if (!cwd) return ''
      return pathInputCombine(cwd, value, pathInputPlatform(cwd, context))
    }
