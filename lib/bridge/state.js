// SessionBridge methods: persisted bridge journal and trace file.

import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { errorText } from '../util.js'

// Version 2 adds `active.follow` to v1 `active.offset`/`active.shadow` (readers only use `sessions`).
const JOURNAL_VERSION = 2

export const stateMethods = {
  armStreamProbe() {
    try {
      const register = this.ctx?.on
      if (typeof register !== 'function') return null
      return register.call(this.ctx, 'agent/assistant-stream', ({ agent, frame } = {}) => {
        const id = String(agent?.session?.id ?? '')
        if (!id || !frame) return
        // STAB-08: diagnostics-only map; drop the oldest id once it is full.
        if (!this.streamSeen.has(id) && this.streamSeen.size >= STREAM_SEEN_MAX) this.streamSeen.delete(this.streamSeen.keys().next().value)
        const row = this.streamSeen.get(id) || { frames: 0, chunks: 0, revision: 0, lastType: '' }
        row.frames += 1
        if (frame.type === 'chunk') row.chunks += 1
        row.revision = Number(frame.revision) || row.revision
        row.lastType = String(frame.type)
        this.streamSeen.set(id, row)
      }, { global: true })
    } catch {
      return null
    }
  },

  traceStream(record) {
    try {
      mkdirSync(dirname(this.streamTracePath), { recursive: true })
      try {
        if (statSync(this.streamTracePath).size > 512 * 1024) writeFileSync(this.streamTracePath, '')
      } catch {
        // file does not exist yet
      }
      appendFileSync(this.streamTracePath, `${JSON.stringify(record)}\n`)
    } catch {
      // diagnostics must never break a turn
    }
  },

  loadJournalSync() {
    try {
      const raw = readFileSync(this.journalPath, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && parsed.sessions && typeof parsed.sessions === 'object') {
        // ST-07/STAB-04: bound a journal left by an older process before use.
        this.journal = parsed.sessions
        try { this.pruneJournal() } catch { /* startup must not fail here */ }
        return parsed.sessions
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        const backup = `${this.journalPath}.corrupt-${new Date().toISOString().replace(/[:.]/gu, '-')}`
        try {
          renameSync(this.journalPath, backup)
          this.log('warn', `bridge journal unreadable, backed up to ${backup}`)
        } catch {
          // Keep going with an empty journal; the original file stays in place.
        }
      }
    }
    return {}
  },

  saveSoon() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      void this.persist()
    }, 500)
    if (typeof this.saveTimer.unref === 'function') this.saveTimer.unref()
  },

  async persist() {
    try {
      // ST-07/STAB-04: prune first, so memory and the file stay bounded and a
      // deleted project's cursor cannot linger forever.
      this.pruneJournal()
      const io = this.journalIO || JOURNAL_IO
      const signature = this.journalSignature()
      // A heartbeat that only bumped `updatedAt` has nothing new to persist.
      if (signature === this.journalWrittenSignature) return
      const serial = (Number(this.journalSerial) || 0) + 1
      this.journalSerial = serial
      const temp = `${this.journalPath}.${process.pid}.${Date.now()}.tmp`
      const text = `${JSON.stringify({ version: JOURNAL_VERSION, sessions: this.journal })}\n`
      await io.mkdir(dirname(this.journalPath), { recursive: true })
      await io.writeFile(temp, text, { encoding: 'utf8', mode: 0o600 })
      if (serial !== this.journalSerial) {
        // STAB-05: a newer snapshot (sync flush or a second persist) started
        // after this one; an in-flight older write must never win the rename.
        try { await io.unlink(temp) } catch { /* temp may already be gone */ }
        return
      }
      await io.rename(temp, this.journalPath)
      if (serial !== this.journalSerial) {
        // 0.6.0 Wave 4B F3: a sync flush (persistSync) can bump the serial and
        // land its newer snapshot *inside* this rename window; the rename just
        // overwrote it with the stale snapshot. Claiming `signature` now would
        // record an older write as current and leave the file behind memory
        // until the next content change. Clear the signature and flush the
        // newest snapshot synchronously: persistSync bumps the serial again, so
        // any writer that lands after a newer one detects the same mismatch
        // exactly once and no writer loops.
        this.journalWrittenSignature = ''
        this.persistSync()
        return
      }
      this.journalWrittenSignature = signature
    } catch (error) {
      this.log('warn', `bridge journal write failed: ${errorText(error)}`)
    }
  },

  /**
   * Synchronous flush for turn end / shutdown. Without it the 500 ms debounce
   * can lose the last offset and bytes, so the next attach replays the final
   * assistant message and turn/end into the restored local session.
   */
  persistSync() {
    try {
      this.pruneJournal()
      const io = this.journalIO || JOURNAL_IO
      const signature = this.journalSignature()
      if (signature === this.journalWrittenSignature) return
      // STAB-05: bump the serial before the synchronous write/rename, so an
      // async persist that resumes afterwards drops its now-stale snapshot.
      this.journalSerial = (Number(this.journalSerial) || 0) + 1
      const temp = `${this.journalPath}.${process.pid}.sync-${Date.now()}.tmp`
      const text = `${JSON.stringify({ version: JOURNAL_VERSION, sessions: this.journal })}\n`
      io.mkdirSync(dirname(this.journalPath), { recursive: true })
      io.writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 })
      io.renameSync(temp, this.journalPath)
      this.journalWrittenSignature = signature
    } catch (error) {
      this.log('warn', `bridge journal sync write failed: ${errorText(error)}`)
    }
  },

  /**
   * ST-07/STAB-04: keep the journal bounded.
   *
   * A journal entry is only a resume cursor: dropping the oldest or a cursor
   * whose project no longer exists costs at most one replay after a crash and
   * nothing at all while the bridge is running. Entries of live sessions and of
   * entries with an unparseable timestamp are always kept.
   *
   * The "project no longer exists" pass only runs once the store has loaded:
   * the bridge is constructed while `store.load()` is still in flight, and
   * pruning against the pre-load empty workspace list would erase every cursor.
   */
  pruneJournal(now = Date.now()) {
    const journal = this.journal
    if (!journal || typeof journal !== 'object') return 0
    const live = new Set(Array.from(this.sessions?.keys?.() || [], (id) => String(id)))
    const storeReady = this.store?.loaded === true && Array.isArray(this.store?.workspaces)
    const known = storeReady ? new Set(this.store.workspaces.map((row) => String(row?.id ?? '')).filter(Boolean)) : null
    let removed = 0
    for (const [sessionId, entry] of Object.entries(journal)) {
      if (live.has(String(sessionId))) continue
      if (!entry || typeof entry !== 'object') {
        delete journal[sessionId]
        removed += 1
        continue
      }
      const updatedAt = journalTime(entry)
      const expired = updatedAt > 0 && now - updatedAt > JOURNAL_TTL_MS
      const orphan = Boolean(known) && Boolean(entry.workspaceId) && !known.has(String(entry.workspaceId))
      if (!expired && !orphan) continue
      delete journal[sessionId]
      removed += 1
    }
    const total = Object.keys(journal).length
    if (total <= JOURNAL_MAX_ENTRIES) return removed
    // Map order would be insertion order, not age: sort by the persisted
    // timestamp so the oldest cursor goes first.
    const droppable = Object.keys(journal)
      .filter((sessionId) => !live.has(String(sessionId)))
      .sort((a, b) => journalTime(journal[a]) - journalTime(journal[b]))
    for (const sessionId of droppable.slice(0, total - JOURNAL_MAX_ENTRIES)) {
      delete journal[sessionId]
      removed += 1
    }
    return removed
  },

  /**
   * STAB-04: drop every cursor of one removed workspace, including cursors left
   * behind by a previous process (they have no live session to delete them).
   */
  forgetWorkspaceJournal(workspaceId) {
    const target = String(workspaceId || '')
    if (!target) return 0
    let removed = 0
    for (const [sessionId, entry] of Object.entries(this.journal || {})) {
      if (String(entry?.workspaceId || '') !== target) continue
      delete this.journal[sessionId]
      removed += 1
    }
    return removed
  },

  /**
   * Journal content without the volatile `updatedAt` stamps, so a follow
   * heartbeat that only refreshes the timestamp does not rewrite the file.
   */
  journalSignature() {
    return JSON.stringify(this.journal || {}, (key, value) => (key === 'updatedAt' ? undefined : value))
  }
}

/** Journal retention: cursors are cheap to lose, a growing file is not. */
const JOURNAL_MAX_ENTRIES = 200
const JOURNAL_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** STAB-08: upper bound of the per-session stream diagnostics map. */
const STREAM_SEEN_MAX = 512

/** Default journal IO; tests inject a slow/fake `journalIO` for the race case. */
const JOURNAL_IO = { mkdir, writeFile, rename, unlink, mkdirSync, writeFileSync, renameSync, unlinkSync }

function journalTime(entry) {
  const value = Date.parse(String(entry?.updatedAt || ''))
  return Number.isFinite(value) ? value : 0
}

// These methods were moved out of lib/bridge.js; the bodies still use `this`
// and are assigned onto SessionBridge.prototype at the end of that module.

