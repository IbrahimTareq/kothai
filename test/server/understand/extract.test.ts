// What a save gives the extract call: its text and its pictures, labelled.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// config.ts freezes the data dir at import.
process.env.KOTHAI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-extract-'))
const { UPLOAD_DIR } = await import('../../../apps/server/config.ts')
const { _useMemoryDb, ownerId, transaction } = await import('../../../apps/server/core/db/open.ts')
const { addItem, getItem, setContent } = await import('../../../apps/server/core/db/items.ts')
const { setOriginal, setSlides, setThumb } = await import('../../../apps/server/core/db/files.ts')
const { extractInput } = await import('../../../apps/server/understand/extract-input.ts')
type NewItem = import('../../../apps/server/core/db/items.ts').NewItem
type Item = import('../../../apps/server/core/db/items.ts').Item
type ContentSource = import('../../../apps/server/core/db/items.ts').ContentSource

const IG = 'https://www.instagram.com/reel/abc/'
const up = (name: string) => path.join(UPLOAD_DIR, name)

function item(
  more: Partial<NewItem> & {
    thumb?: string
    slides?: string[]
    original?: string
    content?: [ContentSource, string]
  } = {},
): Item {
  _useMemoryDb()
  const u = ownerId()
  return transaction(() => {
    const { thumb, slides, original, content, ...rest } = more
    const { id } = addItem(u, { type: 'link', url: 'https://example.com/a', title: 'a', ...rest })
    if (thumb) setThumb(u, id, { name: thumb, ratio: 1 })
    if (slides) setSlides(u, id, slides)
    if (original) setOriginal(u, id, original)
    if (content) setContent(u, id, ...content)
    const got = getItem(u, id)
    assert.ok(got)
    return got
  })
}

test('a video post gives its caption, its cover, then its frames labelled with their time', () => {
  const frames = [0, 2, 4].map(at => ({ file: `/frames/f-${at * 1000}.jpg`, at }))
  const got = extractInput(item({ url: IG, siteText: 'Best café in Madinah', thumb: 'meta-a.jpg' }), frames)
  assert.match(got.text, /Best café in Madinah/)
  assert.deepEqual(got.pictures, [
    { absPath: up('meta-a.jpg'), label: 'Cover' },
    { absPath: '/frames/f-0.jpg', label: 'Frame 1 at 0:00', frame: 1 },
    { absPath: '/frames/f-2000.jpg', label: 'Frame 2 at 0:02', frame: 2 },
    { absPath: '/frames/f-4000.jpg', label: 'Frame 3 at 0:04', frame: 3 },
  ])
})

test('a frame past a minute is labelled in minutes and seconds', () => {
  const got = extractInput(item({ url: IG, siteText: 'x' }), [{ file: '/f.jpg', at: 75.4 }])
  assert.deepEqual(got.pictures, [{ absPath: '/f.jpg', label: 'Frame 1 at 1:15', frame: 1 }])
})

test('a photo post gives every slide, not the cover', () => {
  const got = extractInput(item({ url: IG, siteText: 'x', thumb: 'meta-a.jpg', slides: ['s1.jpg', 's2.jpg'] }), [])
  assert.deepEqual(got.pictures, [
    { absPath: up('s1.jpg'), label: 'Slide 1' },
    { absPath: up('s2.jpg'), label: 'Slide 2' },
  ])
})

test('an article gives its plain text capped at 12,000 characters and its picture', () => {
  const body = `**Bold** start ${'w'.repeat(13_000)}`
  const got = extractInput(item({ siteTitle: 'A page', thumb: 'meta-a.jpg', content: ['article', body] }), [])
  assert.match(got.text, /A page/)
  assert.ok(got.text.includes('Bold start'), 'Markdown is read as plain text')
  assert.ok(!got.text.includes('**'))
  assert.ok(got.text.length <= 'A page\n\n'.length + 12_000)
  assert.deepEqual(got.pictures, [{ absPath: up('meta-a.jpg'), label: 'Cover' }])
})

test('a PDF gives its text capped at 12,000 characters and no picture', () => {
  const got = extractInput(
    item({ type: 'pdf', url: null, thumb: 'page-1.jpg', content: ['file', 'p'.repeat(20_000)] }),
    [],
  )
  assert.equal(got.text, 'p'.repeat(12_000))
  assert.deepEqual(got.pictures, [])
})

test('a note gives its own text', () => {
  const got = extractInput(item({ type: 'note', url: null, note: 'Try Al-Rayah bakery' }), [])
  assert.deepEqual(got, { text: 'Try Al-Rayah bakery', pictures: [] })
})

// The original can be 25 MB or an animated GIF, which the vision call refuses.
test('an image save gives its thumbnail, not its original', () => {
  const got = extractInput(item({ type: 'image', url: null, thumb: 'small.jpg', original: 'orig.gif' }), [])
  assert.deepEqual(got.pictures, [{ absPath: up('small.jpg'), label: 'Picture' }])
})

test('an image save with no thumbnail gives its original', () => {
  const got = extractInput(item({ type: 'image', url: null, original: 'orig.png' }), [])
  assert.deepEqual(got.pictures, [{ absPath: up('orig.png'), label: 'Picture' }])
})

test('a YouTube save gives its captions and thumbnail', () => {
  const got = extractInput(
    item({ url: 'https://www.youtube.com/watch?v=x', thumb: 'yt.jpg', content: ['captions', 'never gonna'] }),
    [],
  )
  assert.match(got.text, /never gonna/)
  assert.deepEqual(got.pictures, [{ absPath: up('yt.jpg'), label: 'Cover' }])
})

// The model reads the post: a person's words about it would come back as finds
// the post never named.
test("a link's person-written note is not given", () => {
  const got = extractInput(item({ siteText: 'The post', note: 'ask Sara about Café Noor' }), [])
  assert.ok(!got.text.includes('Café Noor'))
})
