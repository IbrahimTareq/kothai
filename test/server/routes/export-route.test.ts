// GET /api/v1/export — everything a person has, as one readable JSON file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mockRes, record, records } from '../../helpers/http.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import * as chats from '../../../apps/server/core/db/chats.ts'
import * as settings from '../../../apps/server/core/db/settings.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { handleExport } from '../../../apps/server/routes/export.ts'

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
  handleExport(res)

  assert.equal(sent.code, 200)
  assert.match(sent.headers['content-disposition'], /^attachment; filename="kothai-export-\d{4}-\d{2}-\d{2}\.json"$/)
  assert.equal(sent.headers['content-type'], 'application/json; charset=utf-8')
  const bundle = sent.json()
  assert.equal(bundle.version, 1)
  assert.equal(typeof bundle.exportedAt, 'string')
  const [note] = records(bundle.notes)
  assert.deepEqual(
    [note.title, note.article, note.mindNote, note.thumbDescription, note.tags, note.tagsEdited, note.thumb],
    ['Item one', 'The whole article.', 'my words', 'a red door', ['t'], true, '/uploads/a.jpg'],
  )
  const [exported] = records(bundle.collections)
  assert.deepEqual([exported.id, exported.name, exported.itemIds], [space.id, 'Space one', [item.id]])
  const [question, answer] = records(records(bundle.chats)[0].messages)
  assert.deepEqual([question.text, question.image, answer.text], ['hi', '/uploads/q.png', 'hello'])
  assert.equal(records(answer.sources)[0].title, 'Item one')
  assert.equal(record(record(bundle.settings).current).llm, 'model-a')
})
