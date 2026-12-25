// Saved conversations, most recently used first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { UPLOAD_DIR } from '../../../apps/server/config.ts'
import * as chats from '../../../apps/server/core/db/chats.ts'
import { newLibraryId } from '../../../apps/server/core/db/open.ts'
import { call } from '../../helpers/call.ts'
import { records } from '../../helpers/http.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { restoreItem } from '../../../apps/server/bringback/trash.ts'
import { deleteItem } from '../../../apps/server/core/db/items.ts'
import { trashItem } from '../../../apps/server/core/db/trash.ts'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { provider } from '../../helpers/providers.ts'

// Restoring from the trash asks which models are on.
await initProvider({}, { load: () => provider() })

const ask = (text: string, id: string | null = null) => chats.appendExchange(u, id, { text }, { text: 'a' }).id
const titles = (body: Record<string, unknown>) => records(body.chats).map(c => c.title)

test('chats page by cursor, and one used meanwhile is neither repeated nor lost', async () => {
  fresh()
  const ids = ['one', 'two', 'three', 'four'].map(t => ask(t))
  const first = (await call('GET', '/api/v1/chats?limit=2')).body
  assert.deepEqual([titles(first), first.total], [['four', 'three'], 4])
  ask('five')
  chats.appendExchange(u, ids[2], { text: 'again' }, { text: 'a' })
  const rest = (await call('GET', `/api/v1/chats?limit=2&cursor=${first.next}`)).body
  assert.deepEqual([titles(rest), rest.next], [['two', 'one'], null])
  assert.equal((await call('GET', '/api/v1/chats?cursor=nonsense')).body.code, 'bad_cursor')
})

test('a place in a list that has since been replaced is refused, not answered from the new one', async () => {
  fresh()
  for (const t of ['one', 'two', 'three']) ask(t)
  const { next } = (await call('GET', '/api/v1/chats?limit=1')).body
  newLibraryId() // as a restore and a wipe do
  assert.equal((await call('GET', `/api/v1/chats?cursor=${next}`)).body.code, 'bad_cursor')
})

test('a chat is renamed and deleted, and one that is gone is a 404', async () => {
  fresh()
  const id = ask('one')
  assert.equal((await call('PATCH', `/api/v1/chats/${id}`, { title: ' Better ' })).status, 200)
  assert.equal(chats.get(u, id)?.title, 'Better')
  assert.equal((await call('PATCH', `/api/v1/chats/${id}`, { title: '  ' })).status, 400)
  assert.equal((await call('DELETE', `/api/v1/chats/${id}`)).status, 200)
  for (const [method, body] of [
    ['GET', undefined],
    ['PATCH', { title: 'x' }],
    ['DELETE', {}],
  ] as const)
    assert.equal((await call(method, `/api/v1/chats/${id}`, body)).body.code, 'not_found', method)
})

// The rows went and the files stayed, on the server and in every later backup,
// until the whole library was erased.
test('deleting a chat deletes the pictures its questions were asked with, and no others', async () => {
  fresh()
  mkdirSync(UPLOAD_DIR, { recursive: true })
  const kept = (name: string) => existsSync(path.join(UPLOAD_DIR, name))
  for (const name of ['first.png', 'second.png', 'other.png', 'shared.png'])
    writeFileSync(path.join(UPLOAD_DIR, name), name)
  const askWith = (image: string, id: string | null = null) =>
    chats.appendExchange(u, id, { text: 'q', image }, { text: 'a' }).id
  const id = askWith('first.png')
  askWith('second.png', id)
  askWith('shared.png', id)
  askWith('shared.png', askWith('other.png'))
  assert.equal((await call('DELETE', `/api/v1/chats/${id}`)).status, 200)
  assert.deepEqual(['first.png', 'second.png', 'other.png', 'shared.png'].map(kept), [false, false, true, true])
})

test('the chats about one save are listed by themselves, and among all with its title', async () => {
  fresh()
  const { id } = save({ title: 'A talk', siteTitle: 'The talk' })
  const about = (text: string) => chats.appendExchange(u, null, { text }, { text: 'a' }, id).id
  ask('one')
  about('two')
  about('three')
  const mine = (await call('GET', `/api/v1/chats?item=${id}`)).body
  assert.deepEqual([titles(mine), mine.total], [['three', 'two'], 2])
  const all = records((await call('GET', '/api/v1/chats')).body.chats)
  assert.deepEqual(
    all.map(c => [c.title, c.item]),
    [
      ['three', { id, title: 'The talk' }],
      ['two', { id, title: 'The talk' }],
      ['one', null],
    ],
  )
  const first = (await call('GET', `/api/v1/chats?item=${id}&limit=1`)).body
  assert.deepEqual(titles((await call('GET', `/api/v1/chats?item=${id}&limit=1&cursor=${first.next}`)).body), ['two'])
  assert.deepEqual(titles((await call('GET', '/api/v1/chats?item=nope')).body), [])
})

test('a chat outlives the save it was about', async () => {
  fresh()
  const { id } = save({ title: 'A talk' })
  const chat = chats.appendExchange(u, null, { text: 'q' }, { text: 'a' }, id)
  assert.equal(chat.item?.id, id)
  trashItem(u, id)
  assert.equal(chats.get(u, chat.id)?.item, null, 'in the trash there is nothing to open')
  restoreItem(u, id)
  assert.equal(chats.get(u, chat.id)?.item?.id, id)
  deleteItem(u, id)
  assert.deepEqual([chats.get(u, chat.id)?.messages.length, chats.get(u, chat.id)?.item], [2, null])
})
