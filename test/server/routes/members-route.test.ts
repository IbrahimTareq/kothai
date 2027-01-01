// People who share one library: joining it, what they share, what stays each
// one's own, and leaving. Through the real router throughout.
import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { createKey, startSession } from '../../../apps/server/accounts/index.ts'
import { acceptInvite, createInvite } from '../../../apps/server/accounts/invites.ts'
import { keys, setPassword, userByEmail } from '../../../apps/server/core/db/accounts.ts'
import { copyLibraryTo, replaceLibrary } from '../../../apps/server/core/db/backup.ts'
import * as chats from '../../../apps/server/core/db/chats.ts'
import { clearLibrary } from '../../../apps/server/core/db/library.ts'
import { db, ownerId } from '../../../apps/server/core/db/open.ts'
import { COOKIE_NAME, hashPassword } from '../../../apps/server/lib/auth.ts'
import { call } from '../../helpers/call.ts'
import { createServer } from '../../../apps/server/router.ts'
import { listenOnLoopback, record, records } from '../../helpers/http.ts'
import * as lib from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

await initProvider({}, { load: () => provider() })
beforeEach(() => {
  lib.fresh()
  setPassword(lib.u, 'x', 'owner@example.com')
})

const nobody = { cookie: '' }
const as = (id: string) => ({ cookie: `${COOKIE_NAME}=${startSession(id)}` })
const accept = (token: string, email = 'anna@example.com', password = 'a long password') =>
  call('POST', '/api/v1/invites/accept', { token, email, password }, nobody)
const invite = async () => String((await call('POST', '/api/v1/invites')).body.token)
const chat = (id: string, text: string, image?: string) =>
  chats.appendExchange(id, null, { text, image }, { text: 'An answer.' })
const titles = async (id: string) =>
  records((await call('GET', '/api/v1/chats', undefined, as(id))).body.chats).map(c => c.title)

test('an invitation lets one person in, who signs in with their own password', async () => {
  const token = await invite()
  const joined = await accept(token, ' Anna@Example.com ')
  assert.equal(joined.status, 200)
  const cookie = String(joined.headers.get('set-cookie')).split(';')[0]
  const { account } = (await call('GET', '/api/v1/status', undefined, { cookie })).body
  assert.deepEqual(account, { email: 'anna@example.com', owner: false })
  const signedIn = await call(
    'POST',
    '/api/v1/sessions',
    { email: 'anna@example.com', password: 'a long password' },
    nobody,
  )
  assert.equal(signedIn.status, 200)
  const again = await accept(token, 'ben@example.com')
  assert.deepEqual([again.status, again.body.code], [410, 'bad_link'])
  const { members, invites } = (await call('GET', '/api/v1/members')).body
  assert.deepEqual(
    records(members).map(m => [m.email, m.owner]),
    [
      ['owner@example.com', true],
      ['anna@example.com', false],
    ],
  )
  assert.deepEqual(invites, [])
})

test('a mistake in the form does not use up the invitation', async () => {
  const token = await invite()
  for (const [email, password, code] of [
    ['anna', 'a long password', 'invalid_input'],
    ['anna@example.com', 'short', 'invalid_input'],
    ['owner@example.com', 'a long password', 'email_taken'],
  ])
    assert.equal((await accept(token, email, password)).body.code, code)
  assert.equal(userByEmail('owner@example.com')?.id, lib.u)
  assert.equal((await accept(token)).status, 200)
})

test('two people racing with one link: one gets in', async () => {
  const token = await invite()
  const both = await Promise.all([accept(token, 'a@example.com'), accept(token, 'b@example.com')])
  assert.deepEqual(both.map(r => r.status).sort(), [200, 410])
})

test('a link a week old, cancelled, or made up is refused, the last without hashing', async () => {
  const { token: old } = createInvite(lib.u, new Date(Date.now() - 7 * 24 * 60 * 60_000 - 1000))
  assert.equal((await accept(old)).status, 410)
  const made = (await call('POST', '/api/v1/invites')).body
  const id = String(record(made.invite).id)
  assert.equal((await call('DELETE', `/api/v1/invites/${id}`)).status, 200)
  assert.equal((await accept(String(made.token))).status, 410)
  const time = async (n: number, fn: () => Promise<unknown>) => {
    const from = performance.now()
    for (let i = 0; i < n; i++) await fn()
    return performance.now() - from
  }
  const form = { token: 'made-up', email: 'a@example.com', password: 'a long password' }
  const refusals = await time(10, () => acceptInvite(form))
  assert.ok(refusals < (await time(3, () => hashPassword('a long password'))))
})

test('no invitation is kept in plain text, nor in a backup at all', async () => {
  const token = await invite()
  assert.ok(!JSON.stringify(db().prepare('SELECT * FROM invites').all()).includes(token))
  await withBackup(file => {
    db().prepare('ATTACH DATABASE ? AS copy').run(file)
    assert.equal(db().prepare('SELECT count(*) AS n FROM copy.invites').get()?.n, 0)
    assert.equal(db().prepare('SELECT count(*) AS n FROM copy.users WHERE email IS NOT NULL').get()?.n, 0)
    db().exec('DETACH DATABASE copy')
  })
})

test('the owner and a member see and change the same saves and spaces', async () => {
  const anna = as(lib.addMember('anna@example.com'))
  const theirs = await call('POST', '/api/v1/items', { url: 'https://anna.example/' }, anna)
  const id = String(theirs.body.id)
  lib.save({ url: 'https://owner.example/' })
  for (const who of [anna, as(lib.u)])
    assert.deepEqual(
      records((await call('GET', '/api/v1/items', undefined, who)).body.items)
        .map(i => i.url)
        .sort(),
      ['https://anna.example/', 'https://owner.example/'],
    )
  assert.equal((await call('PATCH', `/api/v1/items/${id}`, { note: 'the owner’s' })).status, 200)
  assert.equal(record((await call('GET', `/api/v1/items/${id}`, undefined, anna)).body.item).note, 'the owner’s')
  assert.equal((await call('POST', '/api/v1/spaces', { name: 'Trip' }, anna)).status, 200)
  assert.equal(records((await call('GET', '/api/v1/spaces')).body.spaces).length, 1)
  assert.equal((await call('DELETE', `/api/v1/items/${id}`, undefined, anna)).status, 200)
  assert.equal(records((await call('GET', '/api/v1/trash')).body.items).length, 1)
})

test('each person has their own chats, with the pictures in them', async () => {
  const anna = lib.addMember('anna@example.com')
  const item = lib.save({ thumb: 'thumb.jpg' })
  const mine = chat(lib.u, 'the owner asks', 'owner.png')
  const hers = chats.appendExchange(
    anna,
    null,
    { text: 'anna asks', image: 'anna.png' },
    { text: 'This.', sources: [item] },
  )
  assert.deepEqual(await titles(lib.u), ['the owner asks'])
  assert.deepEqual(await titles(anna), ['anna asks'])
  // What an answer cites is the library's, and is drawn for her as for the owner.
  assert.ok(hers.messages[1].sources[0].thumb)
  for (const [theirs, other] of [
    [mine, anna],
    [hers, lib.u],
  ] as const) {
    const it = `/api/v1/chats/${theirs.id}`
    assert.equal((await call('GET', it, undefined, as(other))).status, 404)
    assert.equal((await call('PATCH', it, { title: 'x' }, as(other))).status, 404)
    assert.equal((await call('DELETE', it, undefined, as(other))).status, 404)
    const picture = await call('GET', `/api/v1/files/${theirs.messages[0].image?.id}`, undefined, as(other))
    assert.equal(picture.body.error, 'file not found')
  }
  const { chats: exported } = JSON.parse((await call('GET', '/api/v1/export')).text)
  assert.equal(exported.length, 1)
})

test('each person has their own keys, which open the shared library', async () => {
  const anna = lib.addMember('anna@example.com')
  createKey(lib.u, 'the owner’s', 'full')
  const made = await call('POST', '/api/v1/keys', { name: 'hers', scope: 'full' }, as(anna))
  const names = (id: string) => keys(id).map(k => k.name)
  const listed = async (id: string) => {
    const server = createServer()
    const at = `http://127.0.0.1:${await listenOnLoopback(server)}/api/v1/keys`
    const sent = await (await fetch(at, { headers: as(id) })).json()
    server.close()
    return records(sent).map(k => k.name)
  }
  assert.deepEqual([await listed(lib.u), await listed(anna)], [['the owner’s'], ['hers']])
  const id = String(record(made.body.key).id)
  assert.equal((await call('DELETE', `/api/v1/keys/${id}`)).status, 404)
  const { code } = (await call('POST', '/api/v1/phone-codes', {}, as(anna))).body
  await call('POST', '/api/v1/phone-codes/use', { code, keyName: 'her phone' }, nobody)
  assert.deepEqual(names(anna), ['hers', 'her phone'])
})

test('a member is not told of what only the owner can mend', async () => {
  const anna = lib.addMember('anna@example.com')
  const { account } = (await call('GET', '/api/v1/status')).body
  assert.deepEqual(account, { email: 'owner@example.com', owner: true })
  assert.equal((await call('GET', '/api/v1/status', undefined, as(anna))).body.backupFailure, null)
})

test('someone removed is out at once, and what they saved stays', async () => {
  const anna = lib.addMember('anna@example.com')
  const browser = as(anna)
  const key = { authorization: `Bearer ${createKey(anna, 'Script', 'full').token}` }
  await call('POST', '/api/v1/items', { url: 'https://anna.example/' }, browser)
  const { code } = (await call('POST', '/api/v1/phone-codes', {}, browser)).body
  chat(anna, 'anna asks', 'anna.png')
  chat(lib.u, 'the owner asks')
  assert.equal((await call('DELETE', `/api/v1/members/${anna}`)).status, 200)
  for (const was of [browser, key]) assert.equal((await call('GET', '/api/v1/items', undefined, was)).status, 401)
  const phone = await call('POST', '/api/v1/phone-codes/use', { code, keyName: 'x' }, nobody)
  assert.equal(phone.status, 410)
  assert.equal(records((await call('GET', '/api/v1/items')).body.items).length, 1)
  assert.deepEqual(await titles(lib.u), ['the owner asks'])
  assert.equal(db().prepare('SELECT count(*) AS n FROM chats').get()?.n, 1)
  assert.equal(db().prepare("SELECT count(*) AS n FROM files WHERE role = 'chat'").get()?.n, 0)
})

test('the owner cannot be removed', async () => {
  assert.equal((await call('DELETE', `/api/v1/members/${lib.u}`)).status, 404)
  assert.equal((await call('GET', '/api/v1/items')).status, 200)
})

// The owner's id is on every row, so work nobody asked for must not take a
// member for them, whatever the clock said when they joined.
test('the owner is never a member with an earlier date', () => {
  const anna = lib.addMember('anna@example.com')
  db().prepare("UPDATE users SET created_at = '1999-01-01' WHERE id = ?").run(anna)
  assert.equal(ownerId(), lib.u)
})

async function withBackup(use: (file: string) => void) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'kothai-members-'))
  try {
    const file = path.join(dir, 'copy.db')
    copyLibraryTo(file)
    use(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Everything in a backup becomes the owner's, which made them a reader of what
// everyone else had asked.
test('a restore gives each person back their own chats, and nobody those of someone gone', async () => {
  const [anna, ben] = [lib.addMember('anna@example.com'), lib.addMember('ben@example.com')]
  chat(lib.u, 'the owner asks', 'owner.png')
  const hers = chat(anna, 'anna asks', 'anna.png')
  chat(ben, 'ben asks', 'ben.png')
  await withBackup(file => {
    db().prepare('DELETE FROM chats WHERE user_id = ?').run(ben)
    db().prepare('DELETE FROM users WHERE id = ?').run(ben)
    replaceLibrary(lib.u, file)
  })
  assert.deepEqual(await titles(lib.u), ['the owner asks'])
  assert.deepEqual(await titles(anna), ['anna asks'])
  assert.ok(chats.get(anna, hers.id)?.messages[0].image)
  assert.equal(db().prepare('SELECT count(*) AS n FROM chat_messages').get()?.n, 4)
  assert.equal(db().prepare("SELECT count(*) AS n FROM files WHERE role = 'chat'").get()?.n, 2)
})

test('erasing the library erases every person’s chats, and nobody’s sign-in', async () => {
  const anna = lib.addMember('anna@example.com')
  chat(lib.u, 'the owner asks')
  chat(anna, 'anna asks')
  assert.equal(clearLibrary(lib.u).chats, 2)
  assert.deepEqual(await titles(anna), [])
})
