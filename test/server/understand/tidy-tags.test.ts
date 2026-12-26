// One tag spelled two ways becomes one, once, for the whole library.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { add, get, model, process1, reset, u } from '../../helpers/work.ts'
import { setTags } from '../../../apps/server/core/db/items.ts'
import { indexed } from '../../helpers/library.ts'
import { tidyTags } from '../../../apps/server/understand/tidy-tags.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'

beforeEach(reset)

let n = 0
const tagged = (...tags: string[]) => {
  const { id } = add({ url: `https://x/${++n}`, tags })
  writeWords(u, id)
  return id
}

test('the more used spelling wins, once on each save, and search follows', () => {
  const ids = [
    tagged('3d-printing'),
    tagged('3d-printing'),
    tagged('lamp', '3dprinting'),
    tagged('3dprinting', '3d-printing'),
  ]
  tidyTags(u)
  assert.deepEqual(
    ids.map(id => get(id).tags),
    [['3d-printing'], ['3d-printing'], ['3d-printing', 'lamp'], ['3d-printing']],
  )
  assert.deepEqual(indexed('"3dprinting"'), [])
})

test('used as often, the one with its words apart is kept', () => {
  const id = tagged('smarthome')
  tagged('smart-home')
  tidyTags(u)
  assert.deepEqual(get(id).tags, ['smart-home'])
})

test('tags a person chose are left as they are, and so is a name', () => {
  const mine = tagged('3dprinting')
  setTags(u, mine, ['3dprinting'], { edited: true })
  const post = tagged('@ab', 'food')
  tagged('@a_b')
  tagged('@a_b')
  tagged('3d-printing')
  tagged('3d-printing')
  tidyTags(u)
  assert.deepEqual([get(mine).tags, get(post).tags], [['3dprinting'], ['@ab', 'food']])
})

test('it is done once: what comes after is the label’s to spell', () => {
  tidyTags(u)
  tagged('3d-printing')
  tagged('3d-printing')
  const late = tagged('3dprinting')
  tidyTags(u)
  assert.deepEqual(get(late).tags, ['3dprinting'])
})

test('a new label takes the library’s spelling, the most used tag first, with no embedding model', async () => {
  model.on.embed = false
  for (let i = 0; i < 3; i++) tagged('3d-printing', 'lamp')
  tagged('3d-printing')
  model.classify = async () => ({
    type: 'link',
    category: 'C',
    title: 'T',
    summary: 'S',
    tags: ['rare', 'lamp', '3dprinting'],
  })
  assert.deepEqual((await process1({ siteText: 'A lamp to print' })).tags, ['3d-printing', 'lamp', 'rare'])
})
