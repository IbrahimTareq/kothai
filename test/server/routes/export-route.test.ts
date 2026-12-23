// GET /api/v1/export — everything a person has, as one readable JSON file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mockRes, record, records } from '../../helpers/http.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { deleteItem } from '../../../apps/server/core/db/items.ts'
import * as chats from '../../../apps/server/core/db/chats.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { handleExport } from '../../../apps/server/routes/export.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

test('the export holds items, spaces, chats and settings, and downloads as a file', () => {
  fresh()
  const item = save({
    title: 'Item one',
    url: 'https://example.com/a',
    content: 'The whole article.',
    note: 'my words',
    imageText: 'a red door',
    tags: ['t'],
    tagsEdited: true,
    thumb: 'a.jpg',
  })
  const space = spaces.create(u, { name: 'Space one', tags: ['t'] })
  chats.appendExchange(u, null, { text: 'hi', image: 'q.png' }, { text: 'hello', sources: [item] })
  settings.save(u, { models: { llm: 'model-a' } })
  const { res, sent } = mockRes()
  handleExport(me(), res)

  assert.equal(sent.code, 200)
  assert.match(sent.headers['content-disposition'], /^attachment; filename="kothai-export-\d{4}-\d{2}-\d{2}\.json"$/)
  assert.equal(sent.headers['content-type'], 'application/json; charset=utf-8')
  const bundle = sent.json()
  assert.equal(bundle.version, 2)
  assert.equal(typeof bundle.exportedAt, 'string')
  const [kept] = records(bundle.items)
  assert.deepEqual(
    [kept.title, kept.text, kept.note, kept.imageText, kept.tags, kept.tagsEdited],
    ['Item one', 'The whole article.', 'my words', 'a red door', ['t'], true],
  )
  const [exported] = records(bundle.spaces)
  assert.deepEqual([exported.id, exported.name, exported.itemIds], [space.id, 'Space one', [item.id]])
  const [question, answer] = records(records(bundle.chats)[0].messages)
  assert.deepEqual([question.text, answer.text], ['hi', 'hello'])
  assert.equal(records(answer.sources)[0].title, 'Item one')
  // Made again from the rest, as vectors are. And the item handed whole to a
  // chat is not an answer's numbered passages.
  assert.equal(kept.passages, undefined)
  assert.equal(records(answer.sources)[0].passages, undefined)
  assert.equal(record(record(bundle.settings).current).llm, 'model-a')
})

// The quotation in the chat is then the only copy of those words.
test('what a person once typed is still in the export after its item is deleted', () => {
  fresh()
  const typed = save({ content: 'the door code is under the mat' })
  chats.appendExchange(u, null, { text: 'q' }, { text: 'a', sources: [typed] })
  deleteItem(u, typed.id)
  const { res, sent } = mockRes()
  handleExport(me(), res)
  const [, answer] = records(records(sent.json().chats)[0].messages)
  assert.equal(records(answer.sources)[0].text, 'the door code is under the mat')
})
