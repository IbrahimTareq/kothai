// apps/server/backups.ts — the automatic backup Kothai writes to data/backups on its own.
//
// backupIfDue() is what the hourly timer in apps/server/index.ts calls, so it is
// driven directly here: the timer only decides when to ask, and every rule
// about whether to act — due, switched off, short of disk — lives
// in the function. Free space is the one thing mocked; the archive is written
// for real and unpacked with the system tar.
import { test, after, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import type { BackupSchedule } from '@kothai/api'

const DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-backups-test-'))
process.env.KOTHAI_DATA_DIR = DATA_DIR
const BACKUPS = path.join(DATA_DIR, 'backups')
const SCRATCH = mkdtempSync(path.join(os.tmpdir(), 'kothai-backups-scratch-'))
after(() => {
  rmSync(DATA_DIR, { recursive: true, force: true })
  rmSync(SCRATCH, { recursive: true, force: true })
})

// Free space as statfs reports it. Plenty unless a test says otherwise.
let freeBytes = 100 * 1024 ** 3
// Runs once a folder has been listed, for what a deletion does meanwhile.
let listed: (dir: string) => void = () => {}
const realFs = await import('node:fs/promises')
mock.module('node:fs/promises', {
  namedExports: {
    ...realFs,
    statfs: async () => ({ bavail: freeBytes / 4096, bsize: 4096 }),
    readdir: async (...args: Parameters<typeof realFs.readdir>) => {
      const names = await realFs.readdir(...args)
      listed(String(args[0]))
      return names
    },
  },
})

const settings = await import('../../apps/server/core/db/settings.ts')
const { db, newLibraryId } = await import('../../apps/server/core/db/open.ts')
const backup = await import('../../apps/server/core/db/backup.ts')
const found = await import('../../apps/server/core/db/found.ts')
const items = await import('../../apps/server/core/db/items.ts')
const passages = await import('../../apps/server/core/db/passages.ts')
const { writeWords } = await import('../../apps/server/understand/words.ts')
const lib = await import('../helpers/library.ts')
const { initProvider } = await import('../../apps/server/ai/index.ts')
const { handleStatus } = await import('../../apps/server/routes/status.ts')
const { mockRes } = await import('../helpers/http.ts')
const backups = await import('../../apps/server/backups.ts')

lib.fresh()
// Status reports on the AI roles too; with no endpoint each is off.
await initProvider({})

const DAY = 24 * 60 * 60 * 1000
const listing = () => (existsSync(BACKUPS) ? readdirSync(BACKUPS).sort() : [])
const daily = () => listing().filter(f => f.startsWith('kothai-backup-'))

// Pushes a backup's file time into the past, which is how "a day has gone by"
// reaches a function that reads the clock off the files.
function age(name: string, ms: number) {
  const when = new Date(Date.now() - ms)
  utimesSync(path.join(BACKUPS, name), when, when)
}

// A stand-in for an older backup. Retention reads names and times, never
// contents, so the bytes do not matter.
function oldBackup(name: string, msAgo: number) {
  mkdirSync(BACKUPS, { recursive: true })
  writeFileSync(path.join(BACKUPS, name), 'old')
  age(name, msAgo)
}

beforeEach(async () => {
  rmSync(BACKUPS, { recursive: true, force: true })
  freeBytes = 100 * 1024 ** 3
  settings.save(lib.u, { backups: true, schedule: { every: 'day', time: { hour: 3, zone: 'UTC' }, keep: 5 } })
  // A success clears any failure an earlier test left in the module.
  await backups.backupIfDue()
  rmSync(BACKUPS, { recursive: true, force: true })
})

test('with no backup yet, one is written to data/backups — the same archive Download backup gives', async () => {
  lib.save({ url: 'https://in-the-daily.example' })
  await backups.backupIfDue()

  const [name] = daily()
  assert.match(name, /^kothai-backup-.+\.tar\.gz$/)
  const dir = mkdtempSync(path.join(SCRATCH, 'unpack-'))
  execFileSync('tar', ['-xzf', path.join(BACKUPS, name), '-C', dir])
  assert.equal(existsSync(path.join(dir, 'library.db')), true)
})

test('it does not back up again within a day', async () => {
  await backups.backupIfDue()
  await backups.backupIfDue()
  assert.equal(daily().length, 1)
})

test('once the newest daily backup is a day old, another is written', async () => {
  await backups.backupIfDue()
  age(daily()[0], DAY + 60_000)
  await backups.backupIfDue()
  assert.equal(daily().length, 2)
})

test('the newest five daily backups are kept, and older ones deleted', async () => {
  for (let i = 1; i <= 5; i++) oldBackup(`kothai-backup-2026-09-0${i}T03-00-00-000Z.tar.gz`, (10 - i) * DAY)
  await backups.backupIfDue()

  const kept = daily()
  assert.equal(kept.length, 5)
  assert.equal(kept.includes('kothai-backup-2026-09-01T03-00-00-000Z.tar.gz'), false, 'the oldest went')
})

test('as many are kept as the person chose, and a lower limit clears the rest at the next one', async () => {
  for (let i = 1; i <= 5; i++) oldBackup(`kothai-backup-2026-09-0${i}T03-00-00-000Z.tar.gz`, (10 - i) * DAY)
  settings.save(lib.u, { schedule: { keep: 2 } })
  assert.equal(daily().length, 5, 'choosing a limit deletes nothing by itself')
  await backups.backupIfDue()
  const kept = daily()
  assert.equal(kept.length, 2)
  assert.equal(kept.includes('kothai-backup-2026-09-05T03-00-00-000Z.tar.gz'), true, 'the newest of the old ones')
})

// 2026-12-31 is a Thursday.
async function due(schedule: Partial<BackupSchedule>, newest: string, now: string): Promise<boolean> {
  rmSync(BACKUPS, { recursive: true, force: true })
  settings.save(lib.u, { schedule: { every: 'day', weekday: 0, time: { hour: 3, zone: 'UTC' }, ...schedule } })
  oldBackup('kothai-backup-2026-01-01T00-00-00-000Z.tar.gz', 0)
  utimesSync(path.join(BACKUPS, daily()[0]), new Date(newest), new Date(newest))
  mock.timers.enable({ apis: ['Date'], now: Date.parse(now) })
  try {
    await backups.backupIfDue()
  } finally {
    mock.timers.reset()
  }
  return daily().length === 2
}

test('a daily backup waits for its hour, and one missed is made late', async () => {
  assert.equal(await due({}, '2026-12-30T03:20:00Z', '2026-12-31T02:59:00Z'), false)
  assert.equal(await due({}, '2026-12-30T03:20:00Z', '2026-12-31T03:00:00Z'), true)
  assert.equal(await due({}, '2026-12-31T03:00:30Z', '2026-12-31T23:59:00Z'), false)
  assert.equal(await due({}, '2026-12-28T03:20:00Z', '2026-12-31T01:00:00Z'), true, 'the server was off')
})

test('a weekly backup waits for its day and hour', async () => {
  const thursdays = { every: 'week', weekday: 4 } as const
  assert.equal(await due(thursdays, '2026-12-24T03:20:00Z', '2026-12-30T12:00:00Z'), false)
  assert.equal(await due(thursdays, '2026-12-24T03:20:00Z', '2026-12-31T02:59:00Z'), false)
  assert.equal(await due(thursdays, '2026-12-24T03:20:00Z', '2026-12-31T03:00:00Z'), true)
})

test('a monthly backup waits for the 1st, whatever the length of the month', async () => {
  assert.equal(await due({ every: 'month' }, '2026-12-01T03:20:00Z', '2026-12-31T23:00:00Z'), false)
  assert.equal(await due({ every: 'month' }, '2026-12-01T03:20:00Z', '2027-01-01T02:59:00Z'), false)
  assert.equal(await due({ every: 'month' }, '2026-12-01T03:20:00Z', '2027-01-01T03:00:00Z'), true)
})

test('the hour is one on the clock where it was picked, before and after the clocks change', async () => {
  // New York is UTC-5 until 2026-03-08, and UTC-4 from then.
  const there = { time: { hour: 3, zone: 'America/New_York' } }
  assert.equal(await due(there, '2026-03-06T08:10:00Z', '2026-03-07T07:59:00Z'), false)
  assert.equal(await due(there, '2026-03-06T08:10:00Z', '2026-03-07T08:00:00Z'), true)
  assert.equal(await due(there, '2026-03-08T07:10:00Z', '2026-03-09T06:59:00Z'), false)
  assert.equal(await due(there, '2026-03-08T07:10:00Z', '2026-03-09T07:00:00Z'), true)
})

test('copies saved before a restore are kept to the newest three, apart from the daily ones', async () => {
  for (let i = 1; i <= 3; i++) oldBackup(`before-restore-2026-09-0${i}T03-00-00-000Z.tar.gz`, (10 - i) * DAY)
  oldBackup('kothai-backup-2026-09-01T03-00-00-000Z.tar.gz', 2 * DAY)

  const saved = await backups.saveBackup('before-restore')
  assert.match(saved, /^backups\/before-restore-.+\.tar\.gz$/)
  const before = listing().filter(f => f.startsWith('before-restore-'))
  assert.equal(before.length, 3)
  assert.equal(before.includes('before-restore-2026-09-01T03-00-00-000Z.tar.gz'), false)
  assert.equal(daily().length, 1, 'a daily backup is not counted against them')
})

test('switched off, it writes nothing', async () => {
  settings.save(lib.u, { backups: false })
  await backups.backupIfDue()
  assert.deepEqual(listing(), [])
})

test('short of disk space it writes nothing, and says why in the listing', async () => {
  // A backup that filled the disk would fail the live database's next write.
  freeBytes = 1024
  await backups.backupIfDue()
  assert.deepEqual(daily(), [])
  const { failure } = await backups.listBackups()
  assert.match(failure?.error ?? '', /disk space/)
})

// The container log was the only other place a failure showed, and nobody
// reads that daily: the web app shows it as a banner from this.
test('status reports the last backup failure, null after a success', async () => {
  const status = async () => {
    const { res, sent } = mockRes()
    await handleStatus({ userId: lib.u, accountId: lib.u }, res)
    return sent.json().backupFailure as { at: string; error: string } | null
  }
  freeBytes = 1024
  await backups.backupIfDue()
  assert.match((await status())?.error ?? '', /disk space/)
  freeBytes = 100 * 1024 ** 3
  await backups.backupIfDue()
  assert.equal(await status(), null)
})

test('a backup cut short by a crash is never listed, and is cleared away', async () => {
  // Written under a .partial name and renamed only once complete, so a crash
  // leaves something that cannot be mistaken for a backup.
  oldBackup('kothai-backup-2026-09-01T03-00-00-000Z.tar.gz.partial', 2 * DAY)
  await backups.backupIfDue()
  assert.deepEqual(
    listing().filter(f => f.endsWith('.partial')),
    [],
  )
  assert.equal(
    (await backups.listBackups()).files.some(f => f.name.endsWith('.partial')),
    false,
  )
})

test('the listing is newest first, with each file’s kind, time and size', async () => {
  oldBackup('before-restore-2026-09-01T03-00-00-000Z.tar.gz', 2 * DAY)
  await backups.backupIfDue()
  const { files } = await backups.listBackups()
  assert.deepEqual(
    files.map(f => f.kind),
    ['daily', 'before-restore'],
  )
  assert.ok(files[0].size > 0)
  assert.ok(Date.parse(files[0].at) > Date.parse(files[1].at))
})

// A chat, an emptied Trash or a failed picture question deletes files at any
// moment, and one gone between the listing and its turn failed the whole backup.
test('a file deleted while a backup is being made is left out, and the rest is kept', async () => {
  const uploads = path.join(DATA_DIR, 'uploads')
  mkdirSync(uploads, { recursive: true })
  for (const name of ['a.png', 'b.png', 'c.png']) writeFileSync(path.join(uploads, name), name)
  const archive = path.join(SCRATCH, 'meanwhile.tar.gz')
  listed = dir => dir === uploads && rmSync(path.join(uploads, 'b.png'))
  try {
    await backups.writeBackup(createWriteStream(archive))
  } finally {
    listed = () => {}
    rmSync(uploads, { recursive: true })
  }
  const names = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n').sort()
  assert.deepEqual(names, ['library.db', 'uploads/a.png', 'uploads/c.png'])
  assert.equal(execFileSync('tar', ['-xzOf', archive, 'uploads/c.png'], { encoding: 'utf8' }), 'c.png')
})

// Every picture not yet read would be "gone": a day's backup with none of them,
// counted as good, and in time the last complete one deleted for it.
test('erasing the library while a backup is being made fails that backup', async () => {
  const uploads = path.join(DATA_DIR, 'uploads')
  mkdirSync(uploads, { recursive: true })
  const toScratch = () => backups.writeBackup(createWriteStream(path.join(SCRATCH, 'wiped.tar.gz')), newLibraryId)
  await assert.rejects(toScratch(), /erased or restored/, 'before the pictures are listed')
  writeFileSync(path.join(uploads, 'a.png'), 'a')
  listed = dir => {
    if (dir !== uploads) return
    newLibraryId() // as a wipe and a restore do
    rmSync(path.join(uploads, 'a.png'))
  }
  try {
    await assert.rejects(
      backups.writeBackup(createWriteStream(path.join(SCRATCH, 'wiped.tar.gz'))),
      /erased or restored/,
    )
  } finally {
    listed = () => {}
  }
})

test('a backup without its database fails, rather than passing for one', async () => {
  const uploads = path.join(DATA_DIR, 'uploads')
  mkdirSync(uploads, { recursive: true })
  listed = dir => {
    if (dir !== uploads) return
    for (const f of readdirSync(DATA_DIR)) if (/^backup-.*\.db$/.test(f)) rmSync(path.join(DATA_DIR, f))
  }
  try {
    await assert.rejects(backups.writeBackup(createWriteStream(path.join(SCRATCH, 'no-db.tar.gz'))), { code: 'ENOENT' })
  } finally {
    listed = () => {}
  }
})

test('a backup brings finds back, and their passages point at them', () => {
  const { copyLibraryTo, replaceLibrary } = backup
  const item = lib.save({ title: 'Shanghai coffee' })
  const place = {
    kind: 'place',
    city: 'Shanghai',
    details: {},
    seenIn: 'caption',
    frameAt: null,
    frameFile: null,
  } as const
  const [removed] = found.replaceFound(lib.u, item.id, [
    { ...place, name: 'Al Baik' },
    { ...place, name: 'Pushing Coffee' },
  ])
  db().prepare('UPDATE found SET removed_at = ? WHERE id = ?').run(new Date().toISOString(), removed.id)
  // Read again: the live rows start at pos 0, where the removed one still is.
  passages.dropFoundPassages(item.id)
  found.replaceFound(lib.u, item.id, [
    { ...place, name: 'Al Baik' },
    { ...place, name: 'Pushing Coffee' },
    { ...place, name: 'Seesaw Coffee' },
  ])
  writeWords(lib.u, item.id)
  const file = path.join(mkdtempSync(path.join(SCRATCH, 'finds-')), 'copy.db')
  copyLibraryTo(file)
  replaceLibrary(lib.u, file)

  const back = items.getItem(lib.u, item.id)
  assert.deepEqual(
    back?.found.map(f => f.name),
    ['Pushing Coffee', 'Seesaw Coffee'],
  )
  const pointed = db()
    .prepare(
      `SELECT f.name FROM passages p LEFT JOIN found f ON f.id = p.found_id AND f.item_id = p.item_id
         AND f.removed_at IS NULL WHERE p.item_id = ? AND p.kind = 'found' ORDER BY p.pos`,
    )
    .all(item.id)
    .map(r => r.name)
  assert.deepEqual(pointed, ['Pushing Coffee', 'Seesaw Coffee'])
  assert.equal(
    db().prepare('SELECT count(*) AS n FROM found WHERE item_id = ? AND removed_at IS NOT NULL').get(item.id)?.n,
    1,
    'the removed find stays removed',
  )
})

test('a find removed but not yet written out of the words comes back with no passage', () => {
  const { copyLibraryTo, replaceLibrary } = backup
  const item = lib.save({ title: 'Jeddah' })
  const place = { kind: 'place', city: null, details: {}, seenIn: 'caption', frameAt: null, frameFile: null } as const
  const [removed] = found.replaceFound(lib.u, item.id, [{ ...place, name: 'Al Baik' }])
  writeWords(lib.u, item.id)
  // As the backup can find it: removed, its passage not yet rewritten.
  db().prepare('UPDATE found SET removed_at = ? WHERE id = ?').run(new Date().toISOString(), removed.id)
  const file = path.join(mkdtempSync(path.join(SCRATCH, 'finds-')), 'copy.db')
  copyLibraryTo(file)
  replaceLibrary(lib.u, file)

  assert.equal(
    db().prepare("SELECT count(*) AS n FROM passages WHERE item_id = ? AND kind = 'found'").get(item.id)?.n,
    0,
  )
  assert.equal(lib.indexed('text:baik').includes(item.id), false)
})

// Whoever has the last byte thinks it is over, and asking again at once was refused:
// the copy was still being deleted.
test('a backup is over before the last of it is sent', async () => {
  lib.fresh()
  const { writeBackup } = backups
  let again: Promise<void> | undefined
  const nowhere = (final: () => void) =>
    new Writable({
      write: (_chunk, _encoding, done) => done(),
      final: done => {
        final()
        done()
      },
    })
  await writeBackup(
    nowhere(() => {
      again = writeBackup(nowhere(() => {}))
    }),
  )
  await again
  assert.ok(again, 'the end was reached')
  assert.deepEqual(
    readdirSync(DATA_DIR).filter(f => f.startsWith('backup-')),
    [],
  )
})
