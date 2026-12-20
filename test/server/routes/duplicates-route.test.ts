// Tests for apps/server/routes/duplicates.ts — links saved more than once.
//
// Only the importer refuses a link that is already saved; POST /items and
// Telegram store whatever arrives, so the same link pasted twice is two notes.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mockRes, records, text } from '../../helpers/http.ts'
import { fresh, save } from '../../helpers/library.ts'
import { handleDuplicates } from '../../../apps/server/routes/duplicates.ts'
import { ownerId as me } from '../../../apps/server/core/db/open.ts'

beforeEach(fresh)

function groups() {
  const { res, sent } = mockRes()
  handleDuplicates(me(), res)
  assert.equal(sent.code, 200)
  const body = sent.json().groups
  assert.ok(Array.isArray(body))
  return body.map(g => records(g).map(n => text(n.id)))
}

test('the same link under tracking noise and www is one group, oldest first', () => {
  save({ id: 'b', url: 'https://www.instagram.com/reel/AAA/?igsh=x', createdAt: '2026-02-01T00:00:00.000Z' })
  save({ id: 'a', url: 'https://instagram.com/p/AAA/', createdAt: '2026-01-01T00:00:00.000Z' })
  save({ id: 'c', url: 'https://example.com/other' })
  assert.deepEqual(groups(), [['a', 'b']])
})

test('a note without a link is never a duplicate, and distinct queries stay distinct', () => {
  save({ id: 'a', content: 'one' })
  save({ id: 'b', content: 'one' })
  save({ id: 'c', url: 'https://youtube.com/watch?v=AAA' })
  save({ id: 'd', url: 'https://youtube.com/watch?v=BBB' })
  assert.deepEqual(groups(), [])
})
