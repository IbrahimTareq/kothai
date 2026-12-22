// A link saved twice comes back as the card already there. If `save` drops
// `alreadySaved`, the app puts that old card at the top as if it were new.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { API } from '../../apps/web/data/api.ts'

const item = { id: 'a', type: 'link', url: 'https://x.test/', tags: [], slides: [] }
const serverAnswers = (alreadySaved: boolean) => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ id: item.id, alreadySaved, item }), { status: 200 })) as typeof fetch
}

test('a save of a link already there says so', async () => {
  serverAnswers(true)
  const saved = await API.save('https://x.test/')
  assert.equal(saved.alreadySaved, true)
  assert.equal(saved.item.id, 'a')
})

test('a new save is not already saved', async () => {
  serverAnswers(false)
  const saved = await API.save('https://x.test/')
  assert.equal(saved.alreadySaved, false)
  assert.equal(saved.item.id, 'a')
})
