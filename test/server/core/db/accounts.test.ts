// Users and their sessions: browsers, keys and reset links, kept as hashes.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, db, ownerId } from '../../../../apps/server/core/db/open.ts'
import * as accounts from '../../../../apps/server/core/db/accounts.ts'

let u = ''
const now = '2026-12-21T10:00:00.000Z'
const later = '2026-12-21T12:00:00.000Z'
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

const add = (kind: accounts.Kind, hash: string, expiresAt: string | null = null, userId = u) =>
  accounts.addSession(userId, { kind, scope: 'full', name: '', tokenHash: hash, expiresAt, now })

test('the user is unclaimed until an email is set, and is claimed only once', () => {
  assert.equal(accounts.isClaimed(u), false)
  assert.equal(accounts.setPassword(u, 'h1', 'a@example.com'), true)
  assert.equal(accounts.setPassword(u, 'h2', 'b@example.com'), false)
  assert.deepEqual(accounts.userByEmail('a@example.com'), { id: u, passwordHash: 'h1' })
  assert.equal(accounts.userByEmail('b@example.com'), null)
  assert.equal(accounts.isClaimed(u), true)
  accounts.setPassword(u, 'h3')
  assert.equal(accounts.userByEmail('a@example.com')?.passwordHash, 'h3')
})

test('a reset link is never a session, and works once', () => {
  add('reset', 'r', later)
  assert.equal(accounts.sessionByHash('r', now), null)
  assert.equal(accounts.takeResetLink('r', now)?.userId, u)
  assert.equal(accounts.takeResetLink('r', now), null)
})

test('an expired browser session or reset link is nobody', () => {
  add('browser', 'b', now)
  add('reset', 'r', now)
  assert.equal(accounts.sessionByHash('b', later), null)
  assert.equal(accounts.takeResetLink('r', later), null)
  add('key', 'k')
  assert.equal(accounts.sessionByHash('k', later)?.kind, 'key')
})

test('touching moves the last use, and the expiry when given', () => {
  const id = add('browser', 'b', later)
  accounts.touchSession(id, later, '2027-12-21T12:00:00.000Z')
  const s = accounts.sessionByHash('b', later)
  assert.equal(s?.lastUsedAt, later)
  assert.equal(s?.expiresAt, '2027-12-21T12:00:00.000Z')
})

test('ending browser sessions leaves keys', () => {
  add('browser', 'b')
  add('key', 'k')
  add('reset', 'r', later)
  accounts.endBrowserSessions(u)
  assert.equal(accounts.sessionByHash('b', now), null)
  assert.equal(accounts.takeResetLink('r', now), null)
  assert.equal(accounts.sessionByHash('k', now)?.kind, 'key')
})

test("keys are listed and removed per user, never another's", () => {
  db().prepare("INSERT INTO users (id, created_at) VALUES ('other', ?)").run(now)
  const mine = add('key', 'k1')
  const theirs = add('key', 'k2', null, 'other')
  add('browser', 'b')
  assert.deepEqual(
    accounts.keys(u).map(k => k.id),
    [mine],
  )
  assert.equal(accounts.endSession(u, theirs, 'key'), false)
  assert.equal(accounts.sessionByHash('k2', now)?.userId, 'other')
  assert.equal(accounts.endSession(u, mine, 'key'), true)
  assert.deepEqual(accounts.keys(u), [])
})

test('ending one session ends only that one, and only for its user', () => {
  const b = add('browser', 'b')
  assert.equal(accounts.endSession('other', b, 'browser'), false)
  assert.equal(accounts.endSession(u, b, 'key'), false)
  assert.ok(accounts.sessionByHash('b', now))
  assert.equal(accounts.endSession(u, b, 'browser'), true)
  assert.equal(accounts.sessionByHash('b', now), null)
})

test('a wipe and a restore leave the account and its sessions as they were', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const { clearLibrary } = await import('../../../../apps/server/core/db/library.ts')
  const { copyLibraryTo, replaceLibrary } = await import('../../../../apps/server/core/db/backup.ts')
  accounts.setPassword(u, 'h', 'a@example.com')
  add('browser', 'b')
  add('key', 'k')
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kothai-accounts-'))
  try {
    const file = path.join(dir, 'copy.db')
    copyLibraryTo(file)
    clearLibrary(u)
    replaceLibrary(u, file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  assert.equal(accounts.userByEmail('a@example.com')?.id, u)
  assert.equal(accounts.sessionByHash('b', now)?.kind, 'browser')
  assert.equal(accounts.sessionByHash('k', now)?.kind, 'key')
})

test('expired browser sessions and reset links are deleted; keys never expire', () => {
  add('browser', 'old', now)
  add('reset', 'r', now)
  add('browser', 'live', later)
  add('key', 'k')
  accounts.endExpired('2026-12-21T11:00:00.000Z')
  const left = db().prepare('SELECT token_hash FROM sessions ORDER BY token_hash').all()
  assert.deepEqual(
    left.map(r => r.token_hash),
    ['k', 'live'],
  )
})
