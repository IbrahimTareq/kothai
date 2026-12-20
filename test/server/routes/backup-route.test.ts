// GET /api/backup — an online backup of the whole library: the live database
// and every uploaded file, as one .tar.gz.
//
// The point of VACUUM INTO rather than copying the file: the database runs in
// WAL mode, so kothai.db on disk is only part of the story. Copying it while
// the server runs can capture a torn state; VACUUM INTO reads one consistent
// snapshot (committed WAL frames included) and writes a compacted database,
// with no need to stop the container first. That is what makes this usable on
// a PaaS where you cannot stop-and-tar.
//
// Driven through a real listening server: the response is a binary stream, and
// the assertion that matters is that the bytes coming out unpack with an
// ordinary `tar` into a database that opens. That tool, not the extractor the
// restore uses, is what someone with only the file and a terminal has.
import { test, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import { jsonBody, listenOnLoopback } from '../../helpers/http.ts'

// Its own data directory, set before anything imports config.ts (which freezes
// its resolution at import time). The route writes a temp snapshot into
// DATA_DIR, and pointing that at the developer's real ./data would litter it.
const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-backup-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
const SCRATCH = mkdtempSync(path.join(os.tmpdir(), 'kothai-backup-scratch-'))

// The backup refuses to run mid-import; mocked so that state can be driven
// without actually importing anything. Must be installed before router.ts
// pulls the real module in. IMPORT_BUSY is spread through from the real module
// — the route answers with it, so a mock that dropped it would 409 with
// undefined rather than the refusal the client matches on.
let importRunning = false
const realLock = await import('../../../apps/server/data/import-lock.ts')
mock.module('../../../apps/server/data/import-lock.ts', {
  namedExports: { ...realLock, isImportInProgress: () => importRunning },
})

const store = await import('../../../apps/server/data/notes.ts')
const settings = await import('../../../apps/server/data/settings.ts')
const { writeCredentials, readCredentials } = await import('../../../apps/server/data/credentials.ts')
const { setAiCredentials } = await import('../../../apps/server/config.ts')
const { createServer } = await import('../../../apps/server/router.ts')

const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => {
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
  rmSync(SCRATCH, { recursive: true, force: true })
})

// Save the downloaded bytes, unpack them with the system tar, and open the
// database inside. Unpacked outside DATA_DIR so the next test's listing of it
// sees only what the route left behind.
async function downloadAndExtract(res: Response) {
  const dir = mkdtempSync(path.join(SCRATCH, 'extract-'))
  const file = path.join(dir, 'backup.tar.gz')
  writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  execFileSync('tar', ['-xzf', file, '-C', dir])
  return { dir, db: new DatabaseSync(path.join(dir, 'kothai.db'), { readOnly: true }) }
}

const leftoverTemps = () => readdirSync(DATA_DIR).filter(f => f.startsWith('backup-'))

// Cleanup runs in the handler's finally, which lands a tick or two after the
// client has received its last byte — so "no temp file survives" is a promise
// about the end state, not about the instant the download completes.
async function waitForCleanup(timeoutMs = 2000) {
  const deadline = performance.now() + timeoutMs
  while (leftoverTemps().length && performance.now() < deadline) {
    await new Promise(r => setTimeout(r, 10))
  }
  return leftoverTemps()
}

// Waits for any previous backup to finish before starting another. The route
// deliberately allows only one at a time, so back-to-back requests in a test
// file would otherwise race the guard rather than test anything.
async function backup() {
  await waitForCleanup()
  return fetch(`${BASE}/api/backup`)
}

test('the response unpacks into a real SQLite database containing the live notes', async () => {
  store._reset()
  await store.addNote({ type: 'link', content: 'in the backup' })

  const res = await backup()
  assert.equal(res.status, 200)

  const { db } = await downloadAndExtract(res)
  const rows = db.prepare('SELECT data FROM notes').all()
  assert.equal(rows.length, 1)
  assert.equal(JSON.parse(String(rows[0].data)).content, 'in the backup')
})

test('every uploaded file is in it, byte for byte — pasted images exist nowhere else', async () => {
  store._reset()
  mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true })
  const image = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])
  writeFileSync(path.join(DATA_DIR, 'uploads', 'pasted.png'), image)
  try {
    const { dir } = await downloadAndExtract(await backup())
    assert.deepEqual(readFileSync(path.join(dir, 'uploads', 'pasted.png')), image)
  } finally {
    rmSync(path.join(DATA_DIR, 'uploads', 'pasted.png'))
  }
})

test('it is served as a dated file download, not rendered inline', async () => {
  store._reset()
  const res = await backup()
  const disposition = res.headers.get('content-disposition')
  assert.ok(disposition, 'the download header must be present at all')
  assert.match(disposition, /^attachment;/)
  assert.match(disposition, /filename="kothai-backup-\d{4}-\d{2}-\d{2}\.tar\.gz"/)
  assert.doesNotMatch(res.headers.get('content-type') || '', /text|html/)
  await res.arrayBuffer()
})

test('the temp snapshot is deleted afterwards — a backup must not double disk use forever', async () => {
  store._reset()
  await store.addNote({ type: 'link', content: 'x' })
  assert.deepEqual(await waitForCleanup(), [], 'precondition: earlier tests cleaned up after themselves')
  const res = await backup()
  await res.arrayBuffer()
  assert.deepEqual(await waitForCleanup(), [], 'this backup cleaned up too')
})

test('writes queued by a batched operation are committed first, so they are in the backup', async () => {
  // addNote({ persist: false }) leaves the row in an in-memory queue. Without
  // a flush the backup would silently omit it — a backup that quietly drops
  // recent data is worse than one that fails.
  store._reset()
  await store.addNote({ type: 'link', content: 'queued not yet written' }, { persist: false })
  const { db } = await downloadAndExtract(await backup())
  assert.equal(db.prepare('SELECT count(*) n FROM notes').get()?.n, 1)
})

test('it refuses while an import is running rather than snapshotting a half-written library', async () => {
  store._reset()
  importRunning = true
  try {
    const res = await backup()
    assert.equal(res.status, 409)
    assert.equal((await jsonBody(res)).code, 'import_in_progress')
  } finally {
    importRunning = false
  }
  assert.deepEqual(await waitForCleanup(), [], 'a refused backup leaves no temp file')
})

test('two backups at once are refused rather than both writing a full copy of the database', async () => {
  store._reset()
  for (let i = 0; i < 50; i++) await store.addNote({ type: 'link', content: 'x'.repeat(200) })
  await waitForCleanup()
  const [a, b] = await Promise.all([fetch(`${BASE}/api/backup`), fetch(`${BASE}/api/backup`)])
  const codes = [a.status, b.status].sort()
  await Promise.all([a.arrayBuffer(), b.arrayBuffer()])
  assert.deepEqual(codes, [200, 409], 'one wins, the other is told to retry')
})

test('a backup can be taken again immediately after one finishes', async () => {
  // The in-flight guard must be released on every path, or the endpoint works
  // exactly once per process.
  store._reset()
  assert.equal((await (await backup()).arrayBuffer()).byteLength > 0, true)
  const second = await backup()
  assert.equal(second.status, 200)
  await second.arrayBuffer()
})

test('no temp snapshot survives the whole run, including the one the concurrent test lost', async () => {
  assert.deepEqual(await waitForCleanup(), [])
})

// The guarantee the credential store exists to keep. If this ever fails on the
// assertion rather than the setup, something is writing a credential into
// SQLite and the design is breached — find it before doing anything else.
test('a downloaded backup contains no part of a stored credential', async () => {
  writeCredentials({ baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-MUST-NOT-APPEAR' }, DATA_DIR)
  setAiCredentials(readCredentials(DATA_DIR))
  await settings.load()
  await settings.save({ remote: { llm: 'gpt-4o-mini' } })

  const res = await backup()
  assert.equal(res.status, 200)

  // Unzipped, or the search would be through compressed bytes and could not
  // find anything. latin1 so every byte of the binary database maps to a
  // character and a substring search cannot miss a key.
  const dump = gunzipSync(Buffer.from(await res.arrayBuffer())).toString('latin1')
  assert.ok(!dump.includes('sk-MUST-NOT-APPEAR'), 'the API key must not be in the backup')
  assert.ok(!dump.includes('api.openai.com'), 'nor the endpoint it points at')
  assert.ok(dump.includes('gpt-4o-mini'), 'model names ARE settings and should be in it')
})
