// The last step of a save: what each passage is handed to the embedding model
// with, and what makes a library be embedded again.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { add, calls, jobsLeft, model, queue, reset, u, work } from '../../helpers/work.ts'
import { patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { embedKey } from '../../../apps/server/understand/embed-key.ts'
import { floorFor } from '../../../apps/server/find/floor.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import { indexIfNeeded, relabel } from '../../../apps/server/understand/requests.ts'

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

// An item already fetched, labelled and indexed.
async function labelled() {
  const item = add({ title: 'Sourdough', note: 'for mum', fetchedAt: 'x', labelledAt: 'x' })
  setContent(u, item.id, 'page', 'Leave it overnight.')
  queue(item.id, 'index')
  await work()
  return item
}

test('a new label’s title remakes the body paragraph’s vector', async () => {
  const titles = recordTitles()
  const { id } = await labelled()
  titles.clear()
  relabel(u, id)
  await work()
  assert.equal(titles.get('Leave it overnight.'), 'Labelled title')
  assert.ok(!titles.has('for mum'), 'what does not carry the title keeps its vector')
})

test('a title that changes while a paragraph is being embedded leaves no vector of the old one', async () => {
  const titles: (string | undefined)[] = []
  const item = add({ title: 'Sourdough', fetchedAt: 'x', labelledAt: 'x' })
  setContent(u, item.id, 'page', 'Leave it overnight.')
  model.embed = async (text, opts) => {
    if (text === 'Leave it overnight.') {
      titles.push(opts?.title)
      patchItem(u, item.id, { title: 'Rye bread' })
    }
    return [1, 0, 0]
  }
  queue(item.id, 'index')
  await work()
  assert.deepEqual(titles, ['Sourdough', 'Rye bread'])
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

test('a library indexed for a key has its floor measured', async () => {
  await indexed()
  const key = embedKey(u)
  assert.ok(key)
  assert.notEqual(floorFor(u, key), null)
})

test('a floor that cannot be measured fails nothing, and is measured again next time', async t => {
  const logged = t.mock.method(console, 'error', () => {})
  // A model of its own: the controls' vectors are kept for each key, and the
  // test before measured with them.
  settings.save(u, { models: { embed: 'another-model' } })
  model.embed = async (_text, opts) => {
    if (opts?.mode === 'query') throw new Error('the embedding service is down')
    return [1, 0, 0]
  }
  const { id } = await indexed()
  const key = embedKey(u)
  assert.ok(key)
  assert.deepEqual(jobsLeft(), [], 'the item is indexed')
  assert.equal(floorFor(u, key), null)
  assert.equal(logged.mock.callCount(), 1, 'and the failure is not kept quiet')
  model.embed = async () => [1, 0, 0]
  queue(id, 'index')
  await work()
  assert.notEqual(floorFor(u, key), null)
})
