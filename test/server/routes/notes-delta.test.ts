import test from 'node:test'
import assert from 'node:assert/strict'
import { deleteItem, patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import { currentRev, libraryId, newLibraryId } from '../../../apps/server/core/db/open.ts'
import { fresh, save, u } from '../../helpers/library.ts'
import { handleNotesDelta, handleNotes } from '../../../apps/server/routes/notes.ts'
import { mockRes, records } from '../../helpers/http.ts'

const urlOf = (qs: string) => new URL(`http://x/api/notes/delta${qs}`)

test('GET /api/notes/delta of this library returns notes/deleted', async () => {
  fresh()
  const a = save({})
  const r1 = currentRev()
  patchItem(u, a.id, { title: 'patched' })
  const { res, sent } = mockRes()
  handleNotesDelta(res, urlOf(`?since=${r1}&library=${libraryId()}`))
  const body = sent.json()
  assert.equal(body.resync, undefined)
  assert.deepEqual(
    records(body.notes).map(n => n.id),
    [a.id],
  )
  assert.deepEqual(body.deleted, [])
  assert.equal(body.libraryId, libraryId())
})

test('GET /api/notes/delta from another library returns resync: true', async () => {
  fresh()
  save({})
  const { res, sent } = mockRes()
  handleNotesDelta(res, urlOf('?since=0&library=another'))
  const body = sent.json()
  assert.equal(body.resync, true)
  assert.ok('rev' in body)
  assert.ok('libraryId' in body)
  assert.ok('pendingTotal' in body)
})

test('paged /api/notes response includes the rev and the library', async () => {
  fresh()
  save({})
  const { res, sent } = mockRes()
  handleNotes(res, new URL('http://x/api/notes?offset=0&limit=10'))
  const body = sent.json()
  assert.equal(body.rev, currentRev())
  assert.equal(body.libraryId, libraryId())
})

// Polled every few seconds while anything is pending, so what the list leaves
// out (notes-route.test.ts) matters even more here.
test('GET /api/notes/delta leaves out the fields only the server reads', async () => {
  fresh()
  const a = save({})
  const r1 = currentRev()
  patchItem(u, a.id, { title: 'patched' })
  setContent(u, a.id, 'page', 'x'.repeat(8000))
  const { res, sent } = mockRes()
  handleNotesDelta(res, urlOf(`?since=${r1}&library=${libraryId()}`))
  const [card] = records(sent.json().notes)
  assert.equal(card.title, 'patched')
  assert.ok(!('article' in card))
  assert.ok(!('ai' in card))
})

test('a deletion reaches the client, and replacing the library makes it start afresh', () => {
  fresh()
  const a = save()
  const since = currentRev()
  const library = libraryId()
  deleteItem(u, a.id)
  const ask = () => {
    const { res, sent } = mockRes()
    handleNotesDelta(res, urlOf(`?since=${since}&library=${library}`))
    return sent.json()
  }
  assert.deepEqual(ask().deleted, [a.id])
  newLibraryId()
  assert.equal(ask().resync, true)
})
