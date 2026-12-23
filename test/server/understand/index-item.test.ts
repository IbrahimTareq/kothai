// The last step of a save: what each passage is handed to the embedding model
// with, and what makes a library be embedded again.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { add, calls, model, queue, reset, u, work } from '../../helpers/work.ts'
import { setContent } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { embedKey } from '../../../apps/server/understand/embed-key.ts'
import { indexIfNeeded } from '../../../apps/server/understand/requests.ts'

beforeEach(reset)

// The title each text was handed over with.
function recordTitles(): Map<string, string | undefined> {
  const titles = new Map<string, string | undefined>()
  model.embed = async (text, opts) => {
    titles.set(text, opts?.title)
    return [1, 0, 0]
  }
  return titles
}

async function indexed() {
  const item = add({ type: 'note', url: null, title: 'Sourdough', note: 'for mum', imageText: 'a loaf' })
  setContent(u, item.id, 'page', 'Leave it overnight.')
  queue(item.id, 'index')
  await work()
  return item
}

test('a body passage is embedded with its item’s title in front', async () => {
  const titles = recordTitles()
  await indexed()
  assert.equal(titles.get('Leave it overnight.'), 'Sourdough')
})

test('card, note and image passages are embedded as they are', async () => {
  const titles = recordTitles()
  await indexed()
  assert.equal(titles.size, 4, 'card, note, image and body')
  titles.delete('Leave it overnight.')
  assert.deepEqual([...titles.values()], [undefined, undefined, undefined])
})

test('the recipe changed, so vectors from recipe 3 are not used', async () => {
  const item = await indexed()
  // The library as an older version left it: vectors under recipe 3, and no
  // passage knowing where it starts.
  db().exec("UPDATE vectors SET model = '3' || substr(model, instr(model, ':')); UPDATE passages SET at = NULL")
  calls.embed.length = 0
  indexIfNeeded(u)
  await work()
  assert.equal(calls.embed.length, 4)
  assert.deepEqual(
    db()
      .prepare('SELECT DISTINCT model FROM vectors')
      .all()
      .map(r => r.model),
    [embedKey(u)],
  )
  // Indexing again also rewrites the passages, which is how old ones learn `at`.
  assert.equal(db().prepare("SELECT at FROM passages WHERE item_id = ? AND kind = 'body'").get(item.id)?.at, 0)
})
