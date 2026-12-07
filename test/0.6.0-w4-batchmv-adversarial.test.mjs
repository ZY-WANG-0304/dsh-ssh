// 0.6.0 Wave 4B F-11：批量 `mv -f` 提交的对抗性测试（只测，不改产品代码）。
//
// 背景（先用一句话说清「命令注入」）：批量提交时产品把很多条改名拼成一段
// shell 命令，发给远端一次执行。如果路径没有正确「加引号」，路径里的
// `; rm -rf x`、`$(curl evil)`、反引号、换行就会被远端 shell 当成**另一条命令**
// 执行 —— 这就是命令注入。产品用 POSIX 单引号包裹（`posixQuote`）：单引号里的
// 内容一律是字面量，路径里再有 `;`/`$()`/反引号/换行也不会被解释；路径里本身
// 有单引号时按 `'\''`（关引号 + 反斜杠转义一个引号 + 重开引号）处理。
//
// 审计（w4a-security F-11）确认当前实现是正确的，但**没有一条测试用带注入
// 字符的路径验证过**：以后有人把实现改成双引号、或删掉 `'` 的转义，原有测试
// 全用普通路径，不会红。本文件补上这层回归保护：
//   A. 直接驱动 `createSshRemote().moveIntoPlaceMany`，用假的远端 exec 捕获
//      命令字符串，逐字节比对一个**独立的**单引号实现；再用严格语法解析证明
//      整段命令只由「包装关键字 + 两个单引号字面量」组成，没有裸片段；
//   B. 用假 SFTP/exec 世界完整跑 TransferManager 上传：批量成功路径下所有
//      目标路径引用正确、没有任何注入命令被执行；批量失败（回包 N / 坏回包）
//      时回退逐文件 `mv`，回退命令同样逐条校验；
//   C. Windows 单文件提交的 `psQuote`（PowerShell 单引号里把 `'` 写成 `''`）。
// 反向 mutation（报告 §4 有实测输出）：把产品 `posixQuote` 的 `'` 转义去掉后
// A/B 必红，把批量输出校验去掉后「坏回包」用例必红。

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { closeAllSftpSessions } from '../lib/sftp-io.js'
import { TransferManager, createSshRemote } from '../lib/transfer.js'

const HOST = { id: 'h-adversarial', kind: 'ssh', name: 'dev', host: 'dev.example', port: 22, username: 'u' }

// ---------------------------------------------------------------------------
// 独立的「正确引用」参考实现 + 严格解码器
//
// 产品实现只允许是「单引号包裹 + 内嵌单引号写成 '\''」这一种形状。这里不用
// 产品的引用函数当 oracle（那样改坏实现时测试会跟着一起坏），而是自己复述一遍
// POSIX 规则，再逐字节比对；解码器只接受这个形状，任何逃出引号的字符都会让
// 「解出的 from/to」和输入对不上。
// ---------------------------------------------------------------------------

/** `'\''`：关引号、转义一个单引号、重开引号（4 个字符）。 */
const QUOTE_ESCAPE = "'" + '\\' + "''"

/** POSIX 单引号引用：引号内所有字符都是字面量，内嵌 `'` 用 QUOTE_ESCAPE 表示。 */
function posixQuoteReference(value) {
  return `'${String(value).split("'").join(QUOTE_ESCAPE)}'`
}

/** PowerShell 单引号引用：内嵌 `'` 双写。 */
function psQuoteReference(value) {
  return `'${String(value).replace(/'/gu, "''")}'`
}

/** `'\''` / 普通字符组成的单引号 token。 */
const QUOTED_TOKEN = /'(?:[^']|'\\'')*'/u

/** 把一个单引号 token 还原成原字符串。 */
function decodeQuotedToken(token) {
  assert.equal(QUOTED_TOKEN.test(token), true, `not a single-quoted literal: ${token}`)
  return token.slice(1, -1).split(QUOTE_ESCAPE).join("'")
}

/**
 * Strictly decode a batch-commit script:
 *
 *   if mv -f <from> <to> 2>/dev/null; then printf Y; else printf N; fi
 *
 * joined with `; `. The rebuilt script must equal the captured one byte for byte:
 * that is the proof that no path content escaped its quotes (an injected `;`,
 * newline or `$(...)` would either break the match or show up as an extra
 * command). Returns the decoded `{ from, to }` pairs.
 */
function decodeBatchScript(script) {
  const matcher = new RegExp(
    `if mv -f (${QUOTED_TOKEN.source}) (${QUOTED_TOKEN.source}) 2>\\/dev\\/null; then printf Y; else printf N; fi`,
    'gu'
  )
  const pairs = []
  let match
  while ((match = matcher.exec(script)) !== null) {
    pairs.push({ from: decodeQuotedToken(match[1]), to: decodeQuotedToken(match[2]), raw: match[0] })
  }
  assert.notEqual(pairs.length, 0, `captured command is not a batch mv script: ${script}`)
  assert.equal(
    pairs.map((pair) => pair.raw).join('; '),
    script,
    `the captured command contains an unquoted fragment: ${script}`
  )
  return pairs.map(({ from, to }) => ({ from, to }))
}

/** Strictly decode a per-file `mv -f <from> <to>` command. */
function decodeSingleMv(command) {
  const matcher = new RegExp(`^mv -f (${QUOTED_TOKEN.source}) (${QUOTED_TOKEN.source})$`, 'u')
  const match = command.match(matcher)
  assert.ok(match, `captured per-file command is not a quoted mv: ${command}`)
  return { from: decodeQuotedToken(match[1]), to: decodeQuotedToken(match[2]) }
}

// ---------------------------------------------------------------------------
// 对抗性路径样本
// ---------------------------------------------------------------------------

/**
 * `from` is a `.part` path, `to` the final target. Every sample is a real
 * filename byte sequence a POSIX host can carry (not all are legal on Windows,
 * which is why the full upload case below uses a Windows-legal subset).
 */
function adversarialPaths() {
  return [
    "/r/it's.part",
    '/r/a b  c.part',
    '/r/line\nbreak.part',
    '/r/carriage\rreturn.part',
    '/r/tab\tinside.part',
    '/r/$(touch /tmp/dsh-ssh-pwned).part',
    '/r/`touch /tmp/dsh-ssh-pwned`.part',
    '/r/semi;colon && false.part',
    '/r/pipe | cat /etc/passwd.part',
    '/r/redir > /tmp/dsh-ssh-pwned.part',
    '/r/glob * ? [a-z] {a,b}.part',
    '/r/文件-ß-🙂-Ω.part',
    `/r/${'x'.repeat(4096)}.part`,
    "/r/quote'escaping'everywhere'.part",
    '/r/mix \'$(id)\' `id` ; ; newline\nend.part'
  ]
}

// ---------------------------------------------------------------------------
// A. moveIntoPlaceMany：命令逐字节正确、严格解析、无注入
// ---------------------------------------------------------------------------

/** A fake transport that only understands the exact shapes the product sends. */
function makeStrictExec() {
  const state = { uname: 0, batches: [], singles: [], injected: [] }
  const targets = {
    async exec(host, command) {
      const script = String(command)
      if (script === 'uname -s') {
        state.uname += 1
        return { code: 0, stdout: 'Linux\n', stderr: '' }
      }
      if (script.includes('if mv -f ')) {
        let pairs = null
        try {
          pairs = decodeBatchScript(script)
        } catch (error) {
          // A broken quote escapes into a shell fragment: this is the attack.
          state.injected.push({ command: script, reason: error.message })
          return { code: 0, stdout: 'N'.repeat(1), stderr: '' }
        }
        state.batches.push({ script, pairs })
        return { code: 0, stdout: 'Y'.repeat(pairs.length), stderr: '' }
      }
      const single = script.match(/^mv -f /u)
      if (single) {
        const pair = decodeSingleMv(script)
        state.singles.push({ script, pair })
        return { code: 0, stdout: '', stderr: '' }
      }
      state.injected.push({ command: script, reason: 'unexpected command' })
      return { code: 1, stdout: '', stderr: 'unexpected command' }
    }
  }
  return { state, targets }
}

test('F-11 batch mv: adversarial paths stay inside single quotes (byte-exact) and never inject', async () => {
  const world = makeStrictExec()
  const remote = createSshRemote({ targets: world.targets })
  const pairs = adversarialPaths().map((from) => ({ from, to: from.replace(/\.part$/u, '') }))

  const answers = await remote.moveIntoPlaceMany(HOST, pairs)
  assert.ok(answers instanceof Map, 'a POSIX batch must be attempted')
  for (const pair of pairs) {
    assert.equal(answers.get(pair.from), true, `batch must report success for: ${JSON.stringify(pair.from)}`)
  }

  // The transport received exactly one command; it parsed strictly.
  assert.equal(world.state.injected.length, 0, `no command may escape its quotes: ${JSON.stringify(world.state.injected, null, 2)}`)
  assert.equal(world.state.batches.length, 1)
  const { script, pairs: decoded } = world.state.batches[0]
  assert.deepEqual(decoded, pairs, 'strict decoding must round-trip every path exactly')

  // Byte-exact oracle: the command is exactly the documented single-quoted form.
  const expected = pairs
    .map(({ from, to }) => `if mv -f ${posixQuoteReference(from)} ${posixQuoteReference(to)} 2>/dev/null; then printf Y; else printf N; fi`)
    .join('; ')
  assert.equal(script, expected, 'every from/to must be quoted by POSIX single quotes, exactly as specified')

  // The dangerous characters are present, but only as literal bytes inside quotes.
  for (const pair of pairs) {
    assert.ok(script.includes(posixQuoteReference(pair.from)), `from is not quoted as one literal: ${pair.from}`)
    assert.ok(script.includes(posixQuoteReference(pair.to)), `to is not quoted as one literal: ${pair.to}`)
  }
  // An embedded `'` must be the close/escaped/reopen sequence, not a raw quote.
  assert.ok(script.includes(QUOTE_ESCAPE), 'embedded single quotes must use the close/escaped/reopen form')
  // No unquoted newline may survive (a raw newline would end the command early).
  const outsideQuotes = script.replace(/'(?:[^']|'\\'')*'/gu, '')
  assert.equal(/[\n\r]/u.test(outsideQuotes), false, 'no raw control character may appear outside the quoted arguments')
})

test('F-11 batch mv: case-variant targets stay distinct (POSIX is case-sensitive)', async () => {
  const world = makeStrictExec()
  const remote = createSshRemote({ targets: world.targets })
  const pairs = [
    { from: '/r/Case/File.txt.dsh-part-aaaaaaaa', to: '/r/Case/File.txt' },
    { from: '/r/Case/file.txt.dsh-part-bbbbbbbb', to: '/r/Case/file.txt' },
    { from: '/r/Case/FILE.TXT.dsh-part-cccccccc', to: '/r/Case/FILE.TXT' }
  ]
  const answers = await remote.moveIntoPlaceMany(HOST, pairs)
  assert.ok(answers instanceof Map)
  // The Map is keyed by `from`; all three must be present and independent.
  for (const pair of pairs) assert.equal(answers.get(pair.from), true, pair.from)
  assert.equal(world.state.batches[0].pairs.length, 3)
  assert.deepEqual(world.state.batches[0].pairs, pairs)
})

test('F-11 batch mv: hostile stdout (wrong length / wrong charset / exit code) is not trusted', async () => {
  const pair = [{ from: '/r/a.part', to: '/r/a' }]
  const cases = [
    { label: 'extra character', result: { code: 0, stdout: 'YY', stderr: '' } },
    { label: 'unexpected letter', result: { code: 0, stdout: 'X', stderr: '' } },
    { label: 'empty output', result: { code: 0, stdout: '', stderr: '' } },
    { label: 'non-zero exit', result: { code: 1, stdout: 'Y', stderr: 'boom' } }
  ]
  for (const { label, result } of cases) {
    const targets = {
      async exec(host, command) {
        if (String(command) === 'uname -s') return { code: 0, stdout: 'Linux\n', stderr: '' }
        return result
      }
    }
    const remote = createSshRemote({ targets })
    assert.equal(await remote.moveIntoPlaceMany(HOST, pair), null, `untrusted batch output must fall back: ${label}`)
  }
})

test('F-11 single mv: Windows PowerShell quoting doubles embedded quotes and never injects', async () => {
  const state = { uname: 0, commands: [] }
  const targets = {
    async exec(host, command) {
      const script = String(command)
      if (script === 'uname -s') {
        state.uname += 1
        return { code: 0, stdout: 'MINGW64_NT-10.0\n', stderr: '' }
      }
      state.commands.push(script)
      return { code: 0, stdout: '', stderr: '' }
    }
  }
  const remote = createSshRemote({ targets })
  const from = "/r/it's a $(touch /tmp/dsh-ssh-pwned) `id` file.part"
  const to = "/r/it's a $(touch /tmp/dsh-ssh-pwned) `id` file"
  await remote.moveIntoPlace(HOST, from, to)

  assert.equal(state.commands.length, 1)
  const command = state.commands[0]
  const expected = `powershell -NoProfile -NonInteractive -Command "Move-Item -Force -LiteralPath ${psQuoteReference(from)} -Destination ${psQuoteReference(to)}"`
  assert.equal(command, expected, 'Windows single-file commit must use doubled-quote PowerShell literals')
  assert.ok(command.includes("''"), 'an embedded quote must be doubled for PowerShell')
  // The PowerShell literals are the only `'...'` tokens; decode them back exactly.
  // In PowerShell single quotes an embedded `'` is doubled, so `''` is the escape.
  const literals = []
  const matcher = /'(?:[^']|'')*'/gu
  let match
  while ((match = matcher.exec(command)) !== null) {
    literals.push(match[0].slice(1, -1).replace(/''/gu, "'"))
  }
  assert.deepEqual(literals, [from, to], 'PowerShell literals must decode back to the original paths')
})

// ---------------------------------------------------------------------------
// B. 完整上传：批量成功路径 + 批量失败回退逐文件（含注入检测）
// ---------------------------------------------------------------------------

/** A minimal in-memory SFTP channel (stat/open/read/write/close/unlink). */
function makeChannel(state, files) {
  const handlers = new Map()
  const openHandle = (path, flags) => {
    const key = String(path)
    state.handleOpens += 1
    if (String(flags).includes('w')) files.set(key, Buffer.alloc(0))
    return { path: key }
  }
  return {
    outgoing: { state: 'open' },
    once(event, handler) {
      handlers.set(event, handler)
    },
    emit(event) {
      const handler = handlers.get(event)
      if (handler) handler()
    },
    end() {
      state.ended += 1
    },
    stat(path, callback) {
      const key = String(path)
      const data = files.get(key)
      if (!data) {
        const error = new Error(`no such file: ${key}`)
        error.code = 'ENOENT'
        callback(error)
      } else {
        callback(null, { size: data.length, mode: 0o644, isDirectory: () => false })
      }
    },
    readdir(path, callback) {
      callback(null, [])
    },
    open(...args) {
      const callback = args.pop()
      const path = args[0]
      const flags = args.slice(1).find((value) => typeof value === 'string') || 'r'
      callback(null, openHandle(path, flags))
    },
    read(handle, buffer, offset, length, position, callback) {
      const data = files.get(handle.path) || Buffer.alloc(0)
      const start = Number(position) || 0
      const count = Math.max(0, Math.min(length, data.length - start))
      if (count > 0) data.copy(buffer, offset, start, start + count)
      callback(null, count)
    },
    write(handle, buffer, offset, length, position, callback) {
      const start = Number(position) || 0
      const data = files.get(handle.path) || Buffer.alloc(0)
      const next = Buffer.alloc(Math.max(data.length, start + length))
      data.copy(next, 0)
      buffer.copy(next, start, offset, offset + length)
      files.set(handle.path, next.subarray(0, start + length))
      state.writes += 1
      callback(null)
    },
    close(handle, callback) {
      state.closes += 1
      callback(null)
    },
    unlink(path, callback) {
      files.delete(String(path))
      callback(null)
    }
  }
}

/**
 * A fake remote world whose shell only understands the exact command shapes the
 * product sends. Any other command is recorded as `injected` and fails: that is
 * how the test proves a hostile path never became a command of its own.
 *
 * `batchMode`:
 *   - 'ok'          : decode strictly, move every pair, answer Y per pair;
 *   - 'not-applied' : valid `N…` answer for every pair (batch ran, nothing
 *                     moved) so the caller must fall back per file;
 *   - 'garbage'     : structurally invalid answer (wrong length + charset), so
 *                     `moveIntoPlaceMany` must return null and fall back.
 */
function makeUploadWorld({ batchMode = 'ok' } = {}) {
  const files = new Map()
  const state = {
    files,
    exec: { uname: 0, mv: 0, exists: 0 },
    batches: [],
    singles: [],
    renames: [],
    injected: [],
    batchMode,
    sftpOpens: 0,
    handleOpens: 0,
    writes: 0,
    closes: 0,
    ended: 0
  }
  const rename = (from, to) => {
    const data = files.get(from)
    if (!data) return false
    files.delete(from)
    files.set(to, data)
    return true
  }
  const channel = makeChannel(state, files)
  const targets = {
    async exec(host, command) {
      const script = String(command)
      if (script === 'uname -s') {
        state.exec.uname += 1
        return { code: 0, stdout: 'Linux\n', stderr: '' }
      }
      if (script.includes('if mv -f ')) {
        state.exec.mv += 1
        let pairs = null
        try {
          pairs = decodeBatchScript(script)
        } catch (error) {
          state.injected.push({ kind: 'batch', command: script, reason: error.message })
          return { code: 0, stdout: 'N', stderr: '' }
        }
        state.batches.push({ script, pairs })
        if (state.batchMode === 'garbage') return { code: 0, stdout: `Y${'X'.repeat(pairs.length)}`, stderr: '' }
        if (state.batchMode === 'not-applied') return { code: 0, stdout: 'N'.repeat(pairs.length), stderr: '' }
        let out = ''
        for (const pair of pairs) {
          if (rename(pair.from, pair.to)) {
            state.renames.push(pair)
            out += 'Y'
          } else {
            out += 'N'
          }
        }
        return { code: 0, stdout: out, stderr: '' }
      }
      const single = script.match(/^mv -f /u)
      if (single) {
        state.exec.mv += 1
        let pair = null
        try {
          pair = decodeSingleMv(script)
        } catch (error) {
          state.injected.push({ kind: 'single', command: script, reason: error.message })
          return { code: 1, stdout: '', stderr: 'unexpected command' }
        }
        state.singles.push({ script, pair })
        if (rename(pair.from, pair.to)) {
          state.renames.push(pair)
          return { code: 0, stdout: '', stderr: '' }
        }
        return { code: 1, stdout: '', stderr: 'mv: not found' }
      }
      const exists = [...script.matchAll(/if \[ -e ('(?:[^']|'\\'')*') \]; then printf Y; else printf N; fi/gu)]
      if (exists.length > 0) {
        state.exec.exists += 1
        return {
          code: 0,
          stdout: exists.map((match) => (files.has(decodeQuotedToken(match[1])) ? 'Y' : 'N')).join(''),
          stderr: ''
        }
      }
      state.injected.push({ kind: 'other', command: script })
      return { code: 1, stdout: '', stderr: 'unexpected command' }
    }
  }
  const client = {
    sftp(callback) {
      state.sftpOpens += 1
      callback(null, channel)
    }
  }
  return { state, files, targets, ssh: { client: async () => client } }
}

async function makeTempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ssh-w4-batchmv-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

/**
 * Local file names that are legal on every supported OS (Windows forbids
 * `< > : " / \ | ? *` and control chars, so newline/tab live only in the
 * synthetic `moveIntoPlaceMany` case above). All of the dangerous shell
 * metacharacters still reach the remote target path through these names.
 */
const LOCAL_NAMES = [
  "it's a file.txt",
  'a b  c.txt',
  '$(touch pwned).txt',
  '`id`.txt',
  'semi;colon && false.txt',
  '文件-ß-🙂-Ω.txt',
  "quote'quote'quote.txt"
]

async function makeSources(dir, names) {
  await mkdir(dir, { recursive: true })
  const paths = []
  for (const [index, name] of names.entries()) {
    const path = join(dir, name)
    await writeFile(path, Buffer.alloc(24, index + 1))
    paths.push(path)
  }
  return paths
}

function assertNoInjection(state, label) {
  assert.deepEqual(
    state.injected,
    [],
    `${label}: a path escaped its quotes and became a command: ${JSON.stringify(state.injected, null, 2)}`
  )
}

test('F-11 upload: adversarial local names are quoted correctly on both batch and final commit', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir(t)
  const localPaths = await makeSources(join(sandbox, 'src'), LOCAL_NAMES)
  const remoteDir = "/r/adversarial dir/it's $(touch pwned) `id` ; & 文件"
  const world = makeUploadWorld()
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())

  const job = await manager.enqueueUpload({
    host: HOST,
    hostId: HOST.id,
    localPaths,
    remoteDir,
    conflict: 'rename'
  })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'done', JSON.stringify(settled.error))
  assert.equal(settled.files.done, LOCAL_NAMES.length)

  assertNoInjection(world.state, 'upload')
  // One batch commit for the whole upload; every path decoded back exactly.
  assert.equal(world.state.batches.length, 1, 'the upload must commit through one batch exec')
  const decoded = world.state.batches[0].pairs
  assert.equal(decoded.length, LOCAL_NAMES.length)
  for (const [index, name] of LOCAL_NAMES.entries()) {
    const target = decoded[index].to
    assert.equal(target.endsWith(`/${name}`), true, `decoded target must keep the hostile name: ${target}`)
    assert.equal(target.startsWith(remoteDir), true, `decoded target must keep the hostile remote dir: ${target}`)
    assert.ok(world.files.get(target), `the file must land at its quoted target: ${target}`)
    assert.equal(world.files.get(target).equals(await readFile(localPaths[index])), true, `content must be exact: ${name}`)
  }
  // The quoted script itself keeps the embedded-quote escape form.
  const script = world.state.batches[0].script
  assert.ok(script.includes(QUOTE_ESCAPE), 'paths with apostrophes must use the close/escaped/reopen form')
  assert.equal(/[\n\r]/u.test(script.replace(/'(?:[^']|'\\'')*'/gu, '')), false, 'no raw control character outside quotes')
})

test('F-11 upload fallback: a batch that does not apply falls back to per-file mv with the same quoting', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir(t)
  const localPaths = await makeSources(join(sandbox, 'src'), LOCAL_NAMES)
  const remoteDir = "/r/fallback dir/it's $(touch pwned)"
  const world = makeUploadWorld({ batchMode: 'not-applied' })
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())

  const job = await manager.enqueueUpload({
    host: HOST,
    hostId: HOST.id,
    localPaths,
    remoteDir,
    conflict: 'rename'
  })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'done', JSON.stringify(settled.error))
  assert.equal(settled.files.done, LOCAL_NAMES.length)

  assertNoInjection(world.state, 'fallback')
  // 1 batch + one mv per file: the fallback really ran per file, not silently
  // treating "N" as success.
  assert.equal(world.state.batches.length, 1)
  assert.equal(world.state.singles.length, LOCAL_NAMES.length)
  const expectedTargets = new Set(world.state.batches[0].pairs.map((pair) => pair.to))
  for (const { script, pair } of world.state.singles) {
    assert.equal(script, `mv -f ${posixQuoteReference(pair.from)} ${posixQuoteReference(pair.to)}`, 'fallback mv must be quoted identically')
    assert.equal(expectedTargets.has(pair.to), true, `fallback target must match the batch target: ${pair.to}`)
    assert.ok(world.files.get(pair.to), `fallback must land the file: ${pair.to}`)
  }
})

test('F-11 upload fallback: a garbage batch answer is rejected and re-committed per file', async (t) => {
  t.after(() => closeAllSftpSessions())
  const sandbox = await makeTempDir(t)
  const localPaths = await makeSources(join(sandbox, 'src'), LOCAL_NAMES.slice(0, 3))
  const world = makeUploadWorld({ batchMode: 'garbage' })
  const manager = new TransferManager({ ssh: world.ssh, targets: world.targets, log: () => {} })
  t.after(() => manager.dispose())

  const job = await manager.enqueueUpload({ host: HOST, hostId: HOST.id, localPaths, remoteDir: '/r/garbage', conflict: 'rename' })
  const settled = await manager.whenSettled(job.id)
  assert.equal(settled.state, 'done', JSON.stringify(settled.error))
  assert.equal(settled.files.done, 3)

  assertNoInjection(world.state, 'garbage fallback')
  assert.equal(world.state.batches.length, 1, 'one attempt, then the untrusted answer is dropped')
  assert.equal(world.state.singles.length, 3, 'a structural mismatch must fall back to per-file mv')
  for (const { pair } of world.state.singles) {
    assert.ok(world.files.get(pair.to), `fallback must land the file: ${pair.to}`)
  }
})
