// The trash as the Settings page reads it: what is in it and for how long, one
// item put back, and all of it deleted for good.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { initProvider } from '../../../apps/server/ai/index.ts'
import { countItems } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { call } from '../../helpers/call.ts'
import { record, records } from '../../helpers/http.ts'
import * as library from '../../helpers/library.ts'
import { provider } from '../../helpers/providers.ts'

// A restore asks which models are on, so the provider is set up first, as the
// server does before it listens. None is on.
await initProvider({}, { load: () => provider() })

beforeEach(() => library.fresh())

const DAY = 86_400_000
const trash = async () => records((await call('GET', '/api/v1/trash')).body.items)
// Deleted this long ago.
async function deleted(title: string, ago = 0): Promise<string> {
  const { id } = library.save({ title })
  assert.equal((await call('DELETE', `/api/v1/items/${id}`)).status, 200)
  if (ago)
    db()
      .prepare('UPDATE items SET deleted_at = ? WHERE id = ?')
      .run(new Date(Date.now() - ago).toISOString(), id)
  return id
}

test('a deleted item is listed as its card was, with when it went and 30 days left', async () => {
  const { id } = library.save({ title: 'Soup', thumb: 'soup.jpg' })
  const card = records((await call('GET', '/api/v1/items')).body.items)[0]
  await call('DELETE', `/api/v1/items/${id}`)
  const [entry, ...rest] = await trash()
  assert.deepEqual(rest, [])
  const { deletedAt, daysLeft, ...item } = entry
  assert.deepEqual(item, card)
  assert.ok(Math.abs(Date.now() - Date.parse(String(deletedAt))) < 60_000, String(deletedAt))
  assert.equal(daysLeft, 30)
})

test('the days left are 30 less the whole days since, and never below none', async () => {
  await deleted('a', DAY / 2)
  await deleted('b', 29 * DAY)
  await deleted('c', 29.5 * DAY)
  // Expired, and housekeeping has not come round yet.
  await deleted('d', 33 * DAY)
  assert.deepEqual(
    (await trash()).map(i => [i.title, i.daysLeft]),
    [
      ['a', 30],
      ['b', 1],
      ['c', 1],
      ['d', 0],
    ],
  )
})

test('a restored item is answered in full and leaves the trash; a second time it is not there', async () => {
  const id = await deleted('Soup')
  const r = await call('POST', `/api/v1/trash/${id}/restore`)
  assert.equal(r.status, 200)
  const item = record(r.body.item)
  assert.deepEqual([item.id, item.title, item.highlights], [id, 'Soup', []])
  assert.deepEqual(await trash(), [])
  assert.equal(countItems(library.u), 1)
  const again = await call('POST', `/api/v1/trash/${id}/restore`)
  assert.deepEqual([again.status, again.body.code], [404, 'not_found'])
})

test('emptying answers how many went, and leaves what was never deleted', async () => {
  await deleted('a')
  await deleted('b')
  library.save({ title: 'kept' })
  const r = await call('DELETE', '/api/v1/trash')
  assert.deepEqual([r.status, r.body], [200, { deleted: 2 }])
  assert.deepEqual(await trash(), [])
  assert.equal(countItems(library.u), 1)
  assert.deepEqual((await call('DELETE', '/api/v1/trash')).body, { deleted: 0 })
})
