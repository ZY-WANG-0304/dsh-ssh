import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { EditorManager } from '../lib/editor.js'
import { registerFileExtraRoutes } from '../lib/routes/files-extra.js'

for (const [method, suffix] of [['GET', 'edit-status'], ['POST', 'discard-local']]) {
  test(`${suffix}: redact only nonempty status messages`, async t => {
    const store = { root: '/srv/custom-private-store' }
    const manager = new EditorManager({ store, fs: { readdir: async () => [] } })
    clearInterval(manager.idleTimer)
    t.after(() => manager.edits.clear())
    const editId = 'edit12345'
    const record = {
      state: 'error', message: '', outcome: 'not-executed', code: 'file-missing',
      baseline: { localMtimeMs: 11, remoteMtimeMs: 22, remoteSize: 3, sha256: 'abc' }
    }
    manager.edits.set(editId, record)
    // The route must sanitize any successful manager status, including future
    // discard results containing a message; real discard currently clears it.
    const editor = {
      status: id => manager.status(id),
      discardLocal: async id => manager.status(id)
    }
    const routes = new Map()
    registerFileExtraRoutes({ route: (path, handler) => routes.set(path, handler), store, editor })
    const call = async (id = editId) => {
      const path = `/ssh-remote/files/${suffix}`
      const req = Readable.from(method === 'POST' ? [Buffer.from(JSON.stringify({ editId: id }))] : [])
      req.method = method
      req.url = `${path}?editId=${id}`
      const res = { setHeader() {}, end(value) { this.body = JSON.parse(value) } }
      await routes.get(path)(req, res)
      return res
    }
    for (const message of ['', 'Remote /var/www/site.txt is unchanged']) {
      record.message = message
      const expected = manager.status(editId)
      const res = await call()
      assert.equal(res.statusCode, 200)
      assert.deepEqual(res.body, { ok: true, ...expected })
      assert.equal(record.message, message)
    }
    for (const [message, hidden] of [
      ['Read C:\\Users\\Example\\private.txt failed', 'Example'],
      ['Read \\\\private-server\\private-share\\private.txt failed', 'private-server'],
      ['Connection failed password=fixture-secret', 'fixture-secret'],
      ['Read /srv/custom-private-store/edits/private.txt failed', 'custom-private-store']
    ]) {
      record.message = message
      const expected = manager.status(editId)
      const res = await call()
      assert.equal(res.statusCode, 200)
      assert.equal(res.body.ok, true)
      assert.equal(typeof res.body.message, 'string')
      assert.notEqual(res.body.message, message)
      assert.equal(res.body.message.includes(hidden), false)
      const { message: ignored, ...fields } = res.body
      const { message: original, ...expectedFields } = expected
      assert.deepEqual(fields, { ok: true, ...expectedFields })
      assert.equal(record.message, message)
    }
    const missing = await call('unknown-edit')
    assert.equal(missing.statusCode, 404)
    assert.equal(missing.body.ok, false)
  })
}
