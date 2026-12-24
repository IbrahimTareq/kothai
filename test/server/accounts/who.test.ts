// whoIs: the one answer to "who is asking", from a bearer token or the cookie.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createKey, moveCaptureToken, startSession, whoIs } from '../../../apps/server/accounts/index.ts'
import * as store from '../../../apps/server/core/db/accounts.ts'
import { _useMemoryDb, ownerId } from '../../../apps/server/core/db/open.ts'
import { COOKIE_NAME, hashToken, newToken } from '../../../apps/server/lib/auth.ts'
import { mockReq } from '../../helpers/http.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

const asking = (headers: Record<string, string>) => mockReq({ headers })
const T = new Date('2026-12-21T10:00:00.000Z')
const minutes = (n: number) => new Date(T.getTime() + n * 60_000)

test('a browser session is found by its cookie, a key by its bearer token', () => {
  const browser = startSession(u, T)
  const { token } = createKey(u, 'Phone', 'save')
  assert.deepEqual(
    [whoIs(asking({ cookie: `a=b; ${COOKIE_NAME}=${browser}` }), T)?.kind, whoIs(asking({}), T)],
    ['browser', null],
  )
  const key = whoIs(asking({ authorization: `Bearer ${token}` }), T)
  assert.deepEqual([key?.userId, key?.scope, key?.kind], [u, 'save', 'key'])
})

test('a bearer token wins over a cookie', () => {
  const browser = startSession(u, T)
  const { token } = createKey(u, 'Phone', 'save')
  const who = whoIs(asking({ cookie: `${COOKIE_NAME}=${browser}`, authorization: `Bearer ${token}` }), T)
  assert.equal(who?.scope, 'save')
})

test('nobody: a reset link, an old signed cookie, a Basic header, a made-up token', () => {
  const reset = newToken()
  store.addSession(u, {
    kind: 'reset',
    scope: 'full',
    name: '',
    tokenHash: hashToken(reset),
    expiresAt: minutes(60).toISOString(),
    now: T.toISOString(),
  })
  const nobody: Record<string, string>[] = [
    { authorization: `Bearer ${reset}` },
    { cookie: `${COOKIE_NAME}=${reset}` },
    { cookie: `${COOKIE_NAME}=1800000000000.c2lnbmF0dXJl` },
    { authorization: `Basic ${Buffer.from('me:pw').toString('base64')}` },
    { authorization: `Bearer ${newToken()}` },
  ]
  for (const headers of nobody) assert.equal(whoIs(asking(headers), T), null, JSON.stringify(headers))
})

test('use is written at most hourly, and a browser is then given another year and a fresh cookie', () => {
  const browser = startSession(u, T)
  const req = () => asking({ cookie: `${COOKIE_NAME}=${browser}` })
  const first = whoIs(req(), T)
  assert.match(first?.renew ?? '', /Max-Age=31536000/)
  assert.equal(whoIs(req(), minutes(30))?.renew, undefined, 'not again within the hour')
  assert.equal(store.sessionByHash(hashToken(browser), T.toISOString())?.lastUsedAt, T.toISOString())
  assert.ok(whoIs(req(), minutes(61))?.renew)
  const row = store.sessionByHash(hashToken(browser), minutes(61).toISOString())
  assert.equal(row?.expiresAt, new Date(minutes(61).getTime() + 365 * 24 * 3600_000).toISOString())
})

test('a browser unused for a year is signed out', () => {
  const browser = startSession(u, T)
  const later = new Date(T.getTime() + 366 * 24 * 3600_000)
  assert.equal(whoIs(asking({ cookie: `${COOKIE_NAME}=${browser}` }), later), null)
})

test('a key never expires, and never gets a cookie', () => {
  const { token } = createKey(u, 'Script', 'full')
  const who = whoIs(asking({ authorization: `Bearer ${token}` }), new Date('2036-01-01T00:00:00.000Z'))
  assert.equal(who?.kind, 'key')
  assert.equal(who?.renew, undefined)
})

test('the old capture token becomes a save-only key with the same token, and its file goes', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kothai-capture-'))
  try {
    const token = newToken()
    writeFileSync(path.join(dir, 'capture-token.json'), JSON.stringify({ hash: hashToken(token) }))
    moveCaptureToken(u, dir)
    assert.equal(existsSync(path.join(dir, 'capture-token.json')), false)
    const who = whoIs(asking({ authorization: `Bearer ${token}` }))
    assert.equal(who?.scope, 'save')
    assert.deepEqual(
      store.keys(u).map(k => k.name),
      ['Capture token'],
    )
    // Nothing to move the next time.
    moveCaptureToken(u, dir)
    assert.equal(store.keys(u).length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a damaged capture token file is dropped without making a key', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kothai-capture-'))
  try {
    writeFileSync(path.join(dir, 'capture-token.json'), JSON.stringify({ hash: 'not a hash' }))
    moveCaptureToken(u, dir)
    assert.deepEqual(store.keys(u), [])
    assert.equal(existsSync(path.join(dir, 'capture-token.json')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// The secret address (/mcp/<token>) is for claude.ai, which can send no header.
// A token in a path is copied into browser history and pasted into chats, so
// only a key that can do no more than search may be read from there.
test('a token in the path is taken only from an mcp key', () => {
  const browser = startSession(u, T)
  const [mcp, full, save] = (['mcp', 'full', 'save'] as const).map(s => createKey(u, s, s).token)
  const who = whoIs(asking({}), T, mcp)
  assert.deepEqual([who?.userId, who?.scope, who?.kind], [u, 'mcp', 'key'])
  for (const token of [full, save, browser, newToken()]) assert.equal(whoIs(asking({}), T, token), null)
})

test('a token in the path is not tried when a header carries one', () => {
  const browser = startSession(u, T)
  const { token } = createKey(u, 'Claude', 'mcp')
  assert.equal(whoIs(asking({ cookie: `${COOKIE_NAME}=${browser}` }), T, token)?.kind, 'browser')
  assert.equal(whoIs(asking({ authorization: `Bearer ${newToken()}` }), T, token), null)
})
