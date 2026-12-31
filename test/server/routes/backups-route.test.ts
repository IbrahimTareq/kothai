// /api/v1/backups — what Settings shows of the backups kept in data/backups, the
// download of any one of them, and the switch that turns the daily one off.
//
// The download is the part with teeth: it serves a file named by the URL, so
// the only names it may answer are the ones the listing itself produced.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { jsonBody, listenOnLoopback, records } from '../../helpers/http.ts'

const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-backups-route-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
const BACKUPS = path.join(DATA_DIR, 'backups')

const settings = await import('../../../apps/server/core/db/settings.ts')
const lib = await import('../../helpers/library.ts')
const { createServer } = await import('../../../apps/server/router.ts')
// Signed in, as every request past the gate must be.
const { fetchSignedIn: fetch } = await import('../../helpers/call.ts')
lib.fresh()

const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => {
  server.close()
  rmSync(DATA_DIR, { recursive: true, force: true })
})

const DAILY = 'kothai-backup-2026-09-25T03-00-00-000Z.tar.gz'
const BEFORE = 'before-restore-2026-09-24T03-00-00-000Z.tar.gz'
mkdirSync(BACKUPS, { recursive: true })
writeFileSync(path.join(BACKUPS, DAILY), 'daily bytes')
writeFileSync(path.join(BACKUPS, BEFORE), 'before bytes')
// Beside the backups, and must never be served through this route.
writeFileSync(path.join(DATA_DIR, 'secret.txt'), 'not a backup')

const patch = (body: unknown) =>
  fetch(`${BASE}/api/v1/backups`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

test('the listing carries every kept backup, whether the daily one is on, and its last failure', async () => {
  const body = await jsonBody(await fetch(`${BASE}/api/v1/backups`))
  assert.equal(body.enabled, true)
  assert.equal(body.failure, null)
  assert.deepEqual(
    records(body.files)
      .map(f => f.name)
      .sort(),
    [BEFORE, DAILY],
  )
})

test('a listed backup downloads as a file, byte for byte', async () => {
  const res = await fetch(`${BASE}/api/v1/backups/${DAILY}`)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-disposition') ?? '', new RegExp(`^attachment; filename="${DAILY}"`))
  assert.equal(await res.text(), 'daily bytes')
})

for (const name of ['secret.txt', '..%2Fsecret.txt', '..%2F..%2Fetc%2Fpasswd', 'library.db', `${DAILY}.partial`]) {
  test(`a name the listing did not produce is not served: ${name}`, async () => {
    const res = await fetch(`${BASE}/api/v1/backups/${name}`)
    assert.equal(res.status, 404)
    assert.doesNotMatch(await res.text(), /not a backup/)
  })
}

test('switching the daily backup off is kept in the settings table, so it survives a restart', async () => {
  const res = await patch({ enabled: false })
  assert.equal(res.status, 200)
  assert.equal((await jsonBody(res)).enabled, false)
  assert.equal(settings.backups(lib.u).enabled, false)

  assert.equal((await jsonBody(await patch({ enabled: true }))).enabled, true)
})

test('the schedule and the limit are kept, each changed without the others', async () => {
  const before = await jsonBody(await fetch(`${BASE}/api/v1/backups`))
  assert.deepEqual(
    [before.every, before.time, before.keep],
    ['day', { hour: 3, zone: 'UTC' }, 5],
    'an install that never chose',
  )
  const time = { hour: 22, zone: 'Australia/Sydney' }
  await patch({ every: 'week', weekday: 5, time })
  const after = await jsonBody(await patch({ keep: 14 }))
  assert.deepEqual([after.enabled, after.every, after.weekday, after.time, after.keep], [true, 'week', 5, time, 14])
})

// A zone the server cannot read would throw in the hourly timer, with no
// request to answer.
test('a schedule that could not be kept to is refused whole', async () => {
  const before = settings.backups(lib.u)
  for (const body of [
    { every: 'hour' },
    { weekday: 7 },
    { time: { hour: 24, zone: 'UTC' } },
    { time: { hour: 3, zone: 'Mars/Olympus' } },
    { time: { hour: 3 } },
    { keep: 0 },
    { keep: 2.5 },
    { every: 'day', keep: 101 },
  ])
    assert.equal((await patch(body)).status, 400, JSON.stringify(body))
  assert.deepEqual(settings.backups(lib.u), before)
})

test('anything but a true or false is refused', async () => {
  for (const body of [{ enabled: 'no' }, {}, { enabled: 0 }]) {
    assert.equal((await patch(body)).status, 400, JSON.stringify(body))
  }
  assert.equal(settings.backups(lib.u).enabled, true)
})

// The headers are out by then, so the error could not be answered: trying to
// threw inside the router's own catch and ended the process.
test('a download given up halfway leaves the server running', async () => {
  const big = 'kothai-backup-2026-09-26T03-00-00-000Z.tar.gz'
  writeFileSync(path.join(BACKUPS, big), Buffer.alloc(40 * 1024 * 1024))
  const stop = new AbortController()
  const res = await fetch(`${BASE}/api/v1/backups/${big}`, { signal: stop.signal })
  await res.body?.getReader().read()
  stop.abort()
  await new Promise(r => setTimeout(r, 200))
  const health = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(2000) })
  assert.equal(health.status, 200)
})
