// POST /api/v1/wipe — the only irreversible route in the app, so what matters is
// that nothing but the exact confirmation starts it, and that it leaves the
// install's settings alone.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mockReq, mockRes } from '../../helpers/http.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

const DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-wipe-'))
process.env.KOTHAI_DATA_DIR = DIR
mkdirSync(path.join(DIR, 'uploads'))
const { handleWipe } = await import('../../../apps/server/routes/wipe.ts')
const { fresh, save } = await import('../../helpers/library.ts')
const lib = await import('../../helpers/library.ts')
const { countItems } = await import('../../../apps/server/core/db/items.ts')
const { libraryId } = await import('../../../apps/server/core/db/open.ts')
const chats = await import('../../../apps/server/core/db/chats.ts')
const settings = await import('../../../apps/server/core/db/settings.ts')
const spaces = await import('../../../apps/server/core/db/spaces.ts')

const picture = path.join(DIR, 'uploads', 'a.jpg')
beforeEach(() => {
  fresh()
  save({ tags: ['one', 'two'], thumb: 'a.jpg' })
  save({ tags: ['one'], pending: true })
  spaces.create(lib.u, { name: 'S' })
  chats.appendExchange(lib.u, null, { text: 'q' }, { text: 'a' })
  settings.save(lib.u, { configured: true, models: { llm: 'm' } })
  writeFileSync(picture, 'a')
})

// `body` is unknown rather than a shape: the refusal test deliberately posts
// null and a non-JSON string, which is half of what it is checking.
async function wipe(body: unknown) {
  const { res, sent } = mockRes()
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  await handleWipe(me(), mockReq({ method: 'POST', url: '/api/v1/wipe', body: raw }), res)
  return sent
}

test('a wipe takes items, spaces, chats and pictures, and says how many', async () => {
  const before = libraryId()
  const sent = await wipe({ confirm: 'DELETE' })
  assert.equal(sent.code, 200)
  assert.deepEqual(sent.json().cleared, { items: 2, spaces: 1, chats: 1, tags: 2 })
  assert.equal(countItems(lib.u), 0)
  assert.ok(!existsSync(picture), 'pictures are only reachable from the items just deleted')
  assert.notEqual(libraryId(), before, 'so every other device starts afresh')
})

test('a wipe never touches model settings: the app stays configured', async () => {
  await wipe({ confirm: 'DELETE' })
  assert.equal(settings.isConfigured(lib.u), true)
  assert.equal(settings.get(lib.u).llm, 'm')
})

test('anything but the exact confirmation is refused, and clears nothing', async () => {
  for (const body of [{ confirm: '' }, { confirm: 'delete' }, { confirm: ' DELETE ' }]) {
    const sent = await wipe(body)
    assert.equal(sent.code, 400, JSON.stringify(body))
    assert.ok(sent.json().error)
    assert.equal(countItems(lib.u), 2)
    assert.ok(existsSync(picture))
  }
  for (const body of [{}, null, 'not json at all']) await assert.rejects(wipe(body))
  assert.equal(countItems(lib.u), 2)
})
