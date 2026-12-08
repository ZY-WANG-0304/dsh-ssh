// part: 20-api -- HTTP API helper (apiPath/api)
    // ── API ────────────────────────────────────────────────────────────────
    // English fallback for a failure whose *message* only exists in Chinese.
    //
    // The Host translates the actionable half of every catalogued failure
    // (`hint`/`hintEn`), but the message is whatever the producer threw, and
    // most producers write the product language. An English UI would otherwise
    // show a Chinese sentence directly above an English hint. This table is
    // presentation only: it never changes the wire (still `error`/`code`/`hint`/
    // `hintEn`/`retryable`), and the zh path never reads it, so Chinese output
    // stays byte-identical. The original Chinese sentence is kept on the thrown
    // error as `rawMessage` instead of being dropped.
    //
    // Keys are every code in `lib/errors.js` ERROR_CATALOG: the gate in
    // test/0.6.0-client-error-locale.test.mjs keeps the two in step, and a code
    // from outside the catalog falls back to one generic sentence rather than a
    // guessed detail. (Only codes whose producer message is Chinese are actually
    // looked up at runtime; the rest are here so the table can never drift.)
    //
    // Plain literals, not DICT pairs: the zh path keeps the original message, so
    // a zh twin here would be dead weight and `test/i18n-parity.test.mjs` would
    // rightly expect a partner key that no caller ever reads.
    const FAILURE_EN = {
      'config-parse-failed': 'The SSH config file could not be parsed.',
      'config-write-failed': 'The SSH config file could not be written.',
      'edit-not-found': 'This edit session has ended.',
      'editor-unavailable': 'The local editor is not available.',
      'file-binary': 'This is a binary file and cannot be opened as text.',
      'file-is-directory': 'That path is a folder, not a file.',
      'file-missing': 'The file or folder does not exist or cannot be read.',
      'file-remote-changed': 'The remote file changed on the server.',
      'file-too-large': 'The file is too large for this channel.',
      'forward-bind-failed': 'The local port could not be bound.',
      'forward-remote-denied': 'The remote server refused the port forward.',
      'known-host-not-found': 'That host-key record no longer exists.',
      'preflight-failed': 'The remote environment did not pass the install checks.',
      'proxy-hop-denied': 'The jump host refused the port forward.',
      'proxy-hop-failed': 'The jump device could not connect or forward to the target.',
      'proxy-hop-loop': 'The jump chain loops or is too long.',
      'proxy-jump-missing': 'The jump device for this route is missing.',
      'remote-authentication-failed': 'SSH authentication failed.',
      'remote-authentication-key-missing': 'The stored credential could not be read.',
      'remote-authentication-unsupported': 'The server asks for a verification method this plugin does not support.',
      'remote-connection-closed': 'The SSH connection closed unexpectedly.',
      'remote-connection-timeout': 'The SSH operation timed out.',
      'remote-host-key-changed': 'The host key does not match the recorded fingerprint.',
      'remote-host-not-found': 'The host name could not be resolved.',
      'remote-host-unreachable': 'The host is unreachable.',
      'route-all-failed': 'Every route to this device failed.',
      'route-none': 'This device has no usable route.',
      'runtime-disk-low': 'The remote home is low on disk space.',
      'runtime-install-failed': 'Installing the npm package failed.',
      'runtime-node-engine': 'The remote Node version is too old for this build.',
      'runtime-no-service-manager': 'The remote host has no systemd; the service must run under setsid.',
      'runtime-permission': 'The remote directory is not writable.',
      'runtime-port-in-use': 'The target port is already in use.',
      'runtime-registry-unreachable': 'The remote host cannot reach the npm registry.',
      'runtime-sudo-required': 'Installing the system service needs root or sudo.',
      'runtime-unsupported-platform': 'The remote service needs Linux systemd or setsid.',
      'runtime-version-invalid': 'The dsh version is not valid.',
      'source-server-lock-operation-failed': 'The remote install lock could not be created, read or removed.',
      'source-server-lock-recovery-required': 'The remote install lock state cannot be confirmed.',
      'source-server-lock-release-failed': 'The remote install lock could not be released.',
      'source-server-update-in-progress': 'Another desktop is updating the remote service.',
      'ssh-agent-unavailable': 'No usable ssh-agent was found.',
      'terminal-closed': 'This terminal is already closed.',
      'terminal-limit': 'The terminal limit for this device is reached.',
      'terminal-offline': 'The terminal could not reach the host.',
      'transfer-busy': 'Another transfer is still running.',
      'transfer-cancelled': 'The transfer was cancelled.',
      'transfer-connection-lost': 'The connection dropped during the transfer.',
      'transfer-local-disk-full': 'The local disk is full.',
      'transfer-not-found': 'That transfer is no longer tracked.',
      'transfer-permission-denied': 'That path cannot be read or written.',
      'transfer-remote-disk-full': 'The remote disk is full.',
      'transfer-source-missing': 'The local source file is missing.',
      'transfer-target-changed': 'The source or target file changed during the transfer.',
      'transfer-verify-failed': 'The size check after the transfer did not match.'
    }
    // A sentence with no English at all: CJK unified ideographs (all four
    // blocks, so an uncommon character still counts) and nothing else assumed.
    const CJK_TEXT = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{2fa1f}]/u
    /** One sentence for a catalogued code this table has no line for. */
    const FAILURE_EN_GENERIC = 'The request failed.'
    function apiPath(path) {
      return window.location && window.location.protocol === 'dsh-app:' ? `/api${path}` : path
    }
    /** The message the Host actually sent, before any presentation rewrite. */
    function rawFailureMessage(data, status) {
      return (data && (data.error || data.message)) || `HTTP ${status}`
    }
    // Spec T evidence: `stage` (which part of the chain failed) and `action`
    // (the Host's suggested next step) are short tokens (`ssh/auth`,
    // `edit-credentials`), never prose. The Host validates the closed vocabulary
    // before sending, and 50's `errorStageOf`/`errorActionOf` validate it again
    // before a label can exist; this layer only has to keep a bounded plain
    // string on the failure so those consumers can read it. A non-string or an
    // over-long value is dropped instead of coerced — coercing an object would
    // put "[object Object]" into an error row. 64 chars is a deliberate ceiling
    // consistent with the vocabulary: `lib/errors.js` caps an action at 40 chars
    // and the longest stage token (`workspace/anchor-missing`) is 23, so 64
    // leaves headroom for a future family stage without accepting a sentence.
    const SPEC_T_FIELD_LIMIT = 64
    function specTField(value) {
      return typeof value === 'string' && value.length <= SPEC_T_FIELD_LIMIT ? value : ''
    }
    /**
     * Whether the plugin UI is English. The one decision point is
     * 12-i18n-lang.js `isEnglishUi()`: explicit choice, then the DSH host UI
     * language (`<html lang>`), then navigator.language (U-06). Never branch
     * on the host tag itself: that mixed Chinese and English on one screen
     * (i18n-02) and bypasses an explicit choice. The documentElement fallback
     * keeps this part usable in an isolated harness; 12 runs before 20 in the bundle.
     */
    function failureUiIsEnglish() {
      if (typeof isEnglishUi === 'function') return isEnglishUi()
      return String(document.documentElement.lang || '').toLowerCase().startsWith('en')
    }
    /**
     * The message to show for a failed response. A sentence the Host wrote in
     * Chinese is left exactly as sent unless the UI is English, in which case the
     * code's own line replaces it (or one generic sentence when the code is not
     * in the catalog). A message that is already English is never touched, so the
     * rewrite cannot silently drop a producer's own wording.
     */
    function apiFailureMessage(data, status) {
      const raw = rawFailureMessage(data, status)
      if (!CJK_TEXT.test(raw)) return raw
      if (!failureUiIsEnglish()) return raw
      return FAILURE_EN[String(data?.code || '')] || FAILURE_EN_GENERIC
    }
    async function api(method, path, body) {
      const options = { method, headers: {} }
      let controller = null
      let timer = null
      if (typeof AbortController === 'function') {
        controller = new AbortController()
        options.signal = controller.signal
        // A wedged SSH host must not leave the UI waiting forever; 15 s is
        // longer than any healthy status/probe call.
        timer = setTimeout(() => controller.abort(), 15000)
      }
      if (body !== undefined) {
        options.headers['content-type'] = 'application/json'
        options.body = JSON.stringify(body)
      }
      try {
        const response = await fetch(apiPath(path), options)
        const data = await response.json().catch(() => ({}))
        if (!response.ok || data.ok === false) {
          const failure = new Error(apiFailureMessage(data, response.status))
          // Routes hand back stable codes (remote-authentication-failed,
          // source-server-update-in-progress, …) and an optional reason line.
          failure.code = data?.code || ''
          failure.reason = data?.reason || ''
          // The Host adds the next action (`hint`/`hintEn`) to every failed
          // payload; the wizard shows it under the reason line.
          failure.hint = failureUiIsEnglish()
            ? (data?.hintEn || data?.hint || '')
            : (data?.hint || data?.hintEn || '')
          failure.retryable = data?.retryable
          // Spec T (§W-12): the stage the failure happened in and the Host's
          // suggested next action. Copied next to code/hint/retryable, with the
          // same optional/whitelisted style: only the two named string fields
          // cross the boundary, nothing is inferred from the code, and the
          // closed vocabulary is still validated by the consumer (50).
          failure.stage = specTField(data?.stage)
          failure.action = specTField(data?.action)
          // The message above was rewritten for an English UI; keep the sentence
          // the Host actually sent so a caller can still show or log the original.
          // Only set when a rewrite happened, so the zh failure keeps its exact
          // old shape and a payload that was already English gains no field.
          const raw = rawFailureMessage(data, response.status)
          if (raw !== failure.message) failure.rawMessage = raw
          // 0.6.0 W3: a jump failure is observed on the target connection but
          // belongs to the jump device. 45-device-ops rewrites it into「跳板「名」
          // 的问题」from `hop` + `hopDevice` + `causeCode`, and rethrows the same
          // three fields from the route dialog -- so they have to survive here.
          // Optional and whitelisted: a plain failure carries none of them, and
          // neither `cause`/`stack` nor any other Host field crosses a boundary.
          if (data?.hop === 'jump') {
            failure.hop = 'jump'
            const hopDevice = data?.hopDevice
            if (hopDevice && typeof hopDevice === 'object') {
              failure.hopDevice = {
                id: String(hopDevice.id || ''),
                name: String(hopDevice.name || ''),
                address: String(hopDevice.address || '')
              }
            }
            // The code the hop itself reported (wrap, never replace the target's).
            const causeCode = data?.causeCode || data?.cause?.code
            if (typeof causeCode === 'string' && causeCode) failure.causeCode = causeCode
          }
          throw failure
        }
        return data
      } catch (error) {
        if (error?.name === 'AbortError') throw new Error(t('api.timeout'))
        throw error
      } finally {
        if (timer) clearTimeout(timer)
      }
    }

