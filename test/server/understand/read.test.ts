// A saved PDF read in the background: its text made searchable, its own title
// used when it is a real one, and a file that cannot be read failed once, with
// the reason the person sees.
import { test, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { pdfBytes } from '../../helpers/pdf.ts'

// The real reader, unless a test stands in for it.
const real = await import('../../../apps/server/lib/pdf.ts')
const reader = { read: real.readPdf }
mock.module('../../../apps/server/lib/pdf.ts', {
  namedExports: { ...real, readPdf: (p: string) => reader.read(p) },
})

// A namespace, not destructured: `u` changes at every reset.
const w = await import('../../helpers/work.ts')
const { get, reset, UPLOADS, work } = w
const { saveCapture } = await import('../../../apps/server/capture.ts')
const { patchItem } = await import('../../../apps/server/core/db/items.ts')
const { db } = await import('../../../apps/server/core/db/open.ts')
const { queueMissing } = await import('../../../apps/server/core/db/library.ts')
const { indexed, jobs } = await import('../../helpers/library.ts')
const { countPending } = await import('../../../apps/server/core/db/board.ts')
const { retryFailed } = await import('../../../apps/server/core/db/jobs.ts')
const { toDetail } = await import('../../../apps/server/routes/wire.ts')

beforeEach(async () => {
  await reset()
  reader.read = real.readPdf
})

async function savePdf(o: Parameters<typeof pdfBytes>[0], name = 'Scan 0042.pdf') {
  const file = path.join(UPLOADS, `.tmp-${randomUUID()}`)
  writeFileSync(file, pdfBytes(o))
  return (await saveCapture(w.u, { kind: 'file', type: 'pdf', ext: 'pdf', path: file, name })).item
}
const failed = () =>
  db()
    .prepare("SELECT kind, attempts, error FROM jobs WHERE state = 'failed'")
    .all()
    .map(r => ({ kind: String(r.kind), attempts: Number(r.attempts), error: String(r.error) }))

test('a saved PDF is read first, then found by a word inside it', async () => {
  const { id } = await savePdf({ pages: ['A week in ouagadougou'] })
  assert.deepEqual(
    jobs().map(j => j.kind),
    ['read'],
  )
  await work()
  assert.ok(indexed('text:ouagadougou').includes(id))
  const item = get(id)
  assert.equal(item.content?.source, 'file')
  assert.ok(item.fetchedAt)
})

// A PDF arrived not pending, so the web client never watched it being read:
// its title and text turned up only at the next 15 s poll.
test('a PDF being read is pending until it has been', async () => {
  const item = await savePdf({ pages: ['x'] })
  assert.equal(item.pending, true)
  assert.equal(countPending(w.u), 1)
  await work()
  assert.equal(get(item.id).pending, false)
  assert.equal(countPending(w.u), 0)
})

// A restored or moved library's titles are settled, and may be the person's.
test('a PDF read for a restored library keeps its title', async () => {
  w.model.on.llm = false
  const { id } = await savePdf({ title: 'Annual Report 2026', pages: ['x'] })
  db().exec('DELETE FROM jobs')
  w.queue(id, 'read', 'boot')
  await work()
  assert.ok(get(id).fetchedAt)
  assert.equal(get(id).title, 'Scan 0042')
})

// With a language model on, its title would replace either.
test('a good PDF title replaces the file name; a labelled item keeps its title', async () => {
  w.model.on.llm = false
  const good = await savePdf({ title: 'Annual Report 2026', pages: ['x'] })
  const labelled = await savePdf({ title: 'Annual Report 2026', pages: ['x'] })
  patchItem(w.u, labelled.id, { title: 'Chosen', labelledAt: new Date().toISOString() })
  await work()
  assert.equal(get(good.id).title, 'Annual Report 2026')
  assert.equal(get(labelled.id).title, 'Chosen')
})

test('a junk PDF title never replaces the file name', async () => {
  for (const title of [
    'PowerPoint Presentation',
    'Microsoft Word - draft.docx',
    'untitled',
    '  ',
    'scan.pdf',
    'ab',
    'x'.repeat(201),
  ]) {
    await reset()
    w.model.on.llm = false
    const { id } = await savePdf({ title, pages: ['x'] })
    await work()
    assert.equal(get(id).title, 'Scan 0042', title)
  }
})

test('a PDF with no text is read once and not labelled', async () => {
  const { id } = await savePdf({ pages: [''] })
  const kinds: string[] = []
  db().function('seen', (kind: unknown) => {
    kinds.push(String(kind))
    return null
  })
  db().exec('CREATE TEMP TRIGGER seen AFTER INSERT ON jobs BEGIN SELECT seen(NEW.kind); END')
  await work()
  const item = get(id)
  assert.ok(item.fetchedAt)
  assert.equal(item.content, null)
  assert.deepEqual(kinds, ['index'])
})

// Completed without being marked read, it was owed a read again at once, and
// the job list never emptied.
test('a PDF whose file is gone is read once, as having nothing in it', async () => {
  const { id } = w.add({ type: 'pdf', url: null })
  w.queue(id, 'read')
  await work()
  assert.ok(get(id).fetchedAt)
  assert.deepEqual(jobs(), [])
})

test('a PDF that cannot be read fails once with its reason and keeps its card and file', async () => {
  reader.read = async () => {
    throw new real.PdfUnreadable('password')
  }
  const { id } = await savePdf({ pages: ['x'] })
  await work()
  assert.deepEqual(failed(), [{ kind: 'read', attempts: 1, error: 'This PDF is password-protected.' }])
  const item = get(id)
  assert.equal(item.fetchTries, 1)
  assert.ok(item.original && existsSync(path.join(UPLOADS, item.original.name)))
})

test('each reason a PDF cannot be read has its own words', async () => {
  const words = {
    timeout: 'This PDF took too long to read.',
    memory: 'This PDF is too large to read.',
    broken: 'This PDF could not be read.',
  } as const
  for (const [reason, error] of Object.entries(words)) {
    await reset()
    reader.read = async () => {
      throw new real.PdfUnreadable(reason as keyof typeof words)
    }
    await savePdf({ pages: ['x'] })
    await work()
    assert.deepEqual(
      failed().map(f => f.error),
      [error],
    )
  }
})

test('a restored library reads the PDFs it never read', async () => {
  const unread = await savePdf({ pages: ['x'] })
  const read = await savePdf({ pages: ['x'] })
  const given = await savePdf({ pages: ['x'] })
  patchItem(w.u, read.id, { fetchedAt: new Date().toISOString() })
  patchItem(w.u, given.id, { fetchTries: 5 })
  db().exec('DELETE FROM jobs')
  queueMissing(w.u)
  const reads = jobs()
    .filter(j => j.kind === 'read')
    .map(j => j.item)
  assert.deepEqual(reads, [unread.id])
})

// A PDF that stays unread had no word on why: its card looked like any other.
test('why a PDF could not be read is on the item until it is tried again', async () => {
  reader.read = async () => {
    throw new real.PdfUnreadable('timeout')
  }
  const { id } = await savePdf({ pages: ['x'] })
  assert.equal(toDetail(get(id)).problem, null, 'not while it is being read')
  await work()
  assert.equal(toDetail(get(id)).problem, 'This PDF took too long to read.')
  reader.read = real.readPdf
  retryFailed(w.u)
  assert.equal(toDetail(get(id)).problem, null, 'not once it is tried again')
  await work()
  assert.equal(toDetail(get(id)).problem, null, 'not once it has been read')
})

const picture = await sharp({ create: { width: 200, height: 260, channels: 3, background: '#357' } })
  .jpeg()
  .toBuffer()

// A picture book of 17 pages was saved as "PowerPoint Presentation", with nothing in it.
test('pages that are pictures are read by the vision model, each in its place, and page one is the cover', async () => {
  w.model.look = async ({ absPath }) => `Words of ${path.basename(absPath, '.jpg')}`
  const { id } = await savePdf({
    title: 'PowerPoint Presentation',
    pages: ['', 'a page with a text of its own', ''],
    picture,
  })
  await work()
  const item = get(id)
  assert.equal(item.content?.text, 'Words of 1\fa page with a text of its own\fWords of 3')
  assert.deepEqual(w.calls.look.toSorted(), ['1.jpg', '3.jpg'], 'and no call for the page that had text')
  assert.ok(item.thumb && existsSync(path.join(UPLOADS, item.thumb.name)))
  assert.equal(item.thumb.ratio, 0.773)
  assert.ok(item.labelledAt, 'there is something to label it from now')
  assert.ok(indexed('text:words').includes(id))
  assert.deepEqual(item.slides, [], 'two of three pages are no set to turn')
})

test('with no vision model a scan still has its cover, and nothing is asked', async () => {
  w.model.on.vision = false
  const { id } = await savePdf({ pages: [''], picture })
  await work()
  assert.ok(get(id).thumb)
  assert.equal(get(id).content, null)
  assert.deepEqual(w.calls.look, [])
})

test('a restored library pays for no page to be read', async () => {
  const { id } = await savePdf({ pages: [''], picture })
  db().exec('DELETE FROM jobs')
  w.queue(id, 'read', 'boot')
  await work()
  assert.deepEqual(w.calls.look, [])
})

test('a long scan is read so far, and says so', async () => {
  const { id } = await savePdf({ pages: Array(42).fill(''), picture })
  await work()
  assert.equal(w.calls.look.length, 40)
  const pages = get(id).content?.text.split('\f') ?? []
  assert.equal(pages[39], 'What the picture says.')
  assert.match(pages[40], /read the first 40 pages.* 2 more/)
})

// Pulled down on the phone. Its read was behind it, so only its label was new.
test('a PDF asked for afresh is read again', async () => {
  const { relabel } = await import('../../../apps/server/understand/requests.ts')
  w.model.on.vision = false
  const { id } = await savePdf({ pages: [''], picture })
  await work()
  w.model.on.vision = true
  relabel(w.u, id, true)
  assert.equal(get(id).fetchedAt, null)
  await work()
  assert.equal(get(id).content?.text, 'What the picture says.')
})

// In rounds of four, each waited for its slowest page.
test('a page that takes long holds up none of the others', async () => {
  let letGo = () => {}
  const slow = new Promise<void>(r => {
    letGo = r
  })
  w.model.look = async ({ absPath }) => {
    if (path.basename(absPath) === '1.jpg') await slow
    if (w.calls.look.length === 20) letGo()
    return 'words'
  }
  const { id } = await savePdf({ pages: Array(20).fill(''), picture })
  await work()
  assert.equal(get(id).content?.text.split('\f').length, 20)
})

test('a PDF that is all pictures has its pages to turn, in order, and once when it is read again', async () => {
  const { relabel } = await import('../../../apps/server/understand/requests.ts')
  const { id } = await savePdf({ pages: Array(11).fill(''), picture })
  await work()
  const names = () => get(id).slides.map(s => s.name)
  const pages = Array.from({ length: 11 }, (_, i) => `page-${id}-${i + 1}-1.jpg`)
  assert.deepEqual(names(), pages)
  relabel(w.u, id, true)
  await work()
  assert.deepEqual(names(), pages)
  assert.ok(pages.every(n => existsSync(path.join(UPLOADS, n))))
})
