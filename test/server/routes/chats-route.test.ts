// Saved conversations, most recently used first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as chats from '../../../apps/server/core/db/chats.ts'
import { newLibraryId } from '../../../apps/server/core/db/open.ts'
import { call } from '../../helpers/call.ts'
import { records } from '../../helpers/http.ts'
import { fresh, u } from '../../helpers/library.ts'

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
