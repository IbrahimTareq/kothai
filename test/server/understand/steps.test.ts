// A save taken through fetch, label and index, on the real database
// and job list. Each behaviour here was learned from a real library; the old
// tests they come from were enrich-*, thumb-vision, youtube-captions, retag-all
// and thumbnails (git show 98b8979:test/server/ai/).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import {
  add,
  asked,
  calls,
  get,
  httpError,
  jobsLeft,
  model,
  NOTHING,
  process1,
  queue,
  reset,
  u,
  UPLOADS,
  web,
  work,
} from '../../helpers/work.ts'
import { nextSteps, readOnOpening } from '../../../apps/server/understand/next-step.ts'
import { progress } from '../../../apps/server/core/db/job-progress.ts'
import { backlog, readBacklog, relabel, relabelAll } from '../../../apps/server/understand/requests.ts'
import { framesDir } from '../../../apps/server/understand/frames.ts'
import { writeMissingWords, writeWords } from '../../../apps/server/understand/words.ts'
import { deleteItem, getItem, patchItem, setContent, setTags } from '../../../apps/server/core/db/items.ts'
import type { NewItem } from '../../../apps/server/core/db/items.ts'
import type { Extracted } from '../../../apps/server/ai/extract.ts'
import { setOriginal, setThumb } from '../../../apps/server/core/db/files.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { claim, fail, reclaimExpired } from '../../../apps/server/core/db/jobs.ts'
import * as spaces from '../../../apps/server/core/db/spaces.ts'
import { FeatureDisabledError } from '../../../apps/server/ai/roles.ts'
import { plainText } from '@kothai/api/markdown'
import { transcriptOf } from '@kothai/api/transcript'
import { YtDlpFailed } from '../../../apps/server/lib/ytdlp.ts'

// Imported late: it must meet the stand-ins the helper has just installed.
const { fetchPage } = await import('../../../apps/server/understand/fetch.ts')

beforeEach(reset)

const IG = 'https://www.instagram.com/p/AAA111/'
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const LONG = 'a caption of easily fifteen plain words so that nobody needs to look at the picture to know it'
const picture = (name: string) => {
  writeFileSync(path.join(UPLOADS, name), name)
  return { thumb: name, thumbRatio: 1.5 }
}
const words = (q: string) =>
  db()
    .prepare('SELECT p.item_id FROM passage_words w JOIN passages p ON p.id = w.rowid WHERE passage_words MATCH ?')
    .all(`text:"${q}"`)
    .map(r => r.item_id)
const article = (markdown: string) => ({ markdown, text: plainText(markdown), pictures: [] })
const vectors = () => Number(db().prepare('SELECT count(*) AS n FROM vectors').get()?.n)

// ---- fetch ----------------------------------------------------------------------

test('a new link ends up fetched, labelled, indexed, and no longer pending', async () => {
  web.page = async (_u, id) => ({
    ...NOTHING,
    siteTitle: 'Site title',
    siteText: LONG,
    siteName: 'Example',
    article: article('All about Ouagadougou.'),
    ...picture(`meta-${id}.jpg`),
  })
  const item = await process1()
  assert.deepEqual(
    [item.siteTitle, item.siteText, item.siteName, item.content, item.thumb?.ratio],
    ['Site title', LONG, 'Example', { source: 'article', text: 'All about Ouagadougou.' }, 1.5],
  )
  assert.deepEqual([item.title, item.category, item.tags], ['Labelled title', 'Labelled', ['topic']])
  assert.ok(item.fetchedAt && item.labelledAt)
  assert.equal(item.pending, false)
  assert.deepEqual(jobsLeft(), [])
  assert.deepEqual(words('Ouagadougou'), [item.id])
  assert.equal(vectors(), 2, 'the card and the article')
})

test('with AI off a link is still fetched, titled from its page, and found by its words', async () => {
  model.on = { llm: false, embed: false, vision: false, speech: false }
  web.page = async () => ({ ...NOTHING, siteTitle: 'A real title' })
  const item = await process1()
  assert.equal(item.title, 'A real title', 'not the placeholder the save made up')
  assert.equal(item.pending, false)
  assert.deepEqual(words('real'), [item.id])
  assert.deepEqual([calls.classify.length, calls.embed.length, vectors()], [0, 0, 0])
})

test('a fetch that finds nothing blanks nothing the item already had', async () => {
  model.on.llm = false
  const item = await process1({ siteTitle: 'From the export', account: 'me' })
  assert.deepEqual([item.siteTitle, item.account, item.title], ['From the export', 'me', 'placeholder'])
  assert.ok(item.fetchedAt)
})

test('a wall changes nothing on the card', async () => {
  model.on.llm = false
  const { id } = add({ siteTitle: 'Bread', siteText: 'About bread', siteName: 'Bakery' })
  setThumb(u, id, { name: picture('meta-old.jpg').thumb, ratio: 1 })
  setContent(u, id, 'page', 'The page as it was.')
  web.page = async (_u, id) => ({
    siteTitle: 'Just a moment...',
    siteText: 'Checking your browser',
    siteName: 'Cloudflare',
    author: 'Cloudflare',
    article: article('Verify you are human. '.repeat(20)),
    ...picture(`meta-${id}.jpg`),
    wall: true,
  })
  queue(id, 'fetch')
  await work()
  const item = get(id)
  assert.deepEqual(
    [item.siteTitle, item.siteText, item.siteName, item.account, item.content, item.thumb?.name],
    ['Bread', 'About bread', 'Bakery', null, { source: 'page', text: 'The page as it was.' }, 'meta-old.jpg'],
  )
  assert.ok(item.fetchedAt)
  assert.deepEqual(jobsLeft(), [])
  assert.equal(existsSync(path.join(UPLOADS, `meta-${id}.jpg`)), false, 'the wall’s picture is not kept')
})

// A card with an article kept from an earlier read, and what a later read of a
// moved, parked or emptied page must leave of it.
const kept = () => {
  const { id } = add({
    siteTitle: 'Bread',
    siteText: 'About bread',
    siteName: 'Bakery',
    fetchedAt: 'x',
    labelledAt: 'x',
  })
  setThumb(u, id, { name: picture('meta-old.jpg').thumb, ratio: 1 })
  setContent(u, id, 'article', 'The article as it was.')
  return id
}
const reread = async (id: string) => {
  queue(id, 'fetch')
  await work()
  const item = get(id)
  return [item.title, item.siteTitle, item.siteText, item.siteName, item.content?.text, item.thumb?.name]
}
const UNCHANGED = ['placeholder', 'Bread', 'About bread', 'Bakery', 'The article as it was.', 'meta-old.jpg']

test('a page that moved elsewhere changes nothing on the card', async t => {
  const warned = t.mock.method(console, 'warn', () => {})
  web.page = async () => ({ ...NOTHING, article: null, moved: true, wall: true })
  assert.deepEqual(await reread(kept()), UNCHANGED)
  assert.equal(warned.mock.callCount(), 0, 'fetchLinkMeta has said where it went; it is not a wall')
})

// The page is a wall, so fetchLinkMeta gives no article; only oEmbed's fields.
test('a wall oEmbed still describes keeps the stored article', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 'From oEmbed', article: null, wall: false })
  assert.deepEqual(await reread(kept()), UNCHANGED)
})

test('a page that once held an article and now holds none changes nothing on the card', async () => {
  web.page = async (_u, id) => ({
    ...NOTHING,
    siteTitle: 'Page not found',
    siteText: 'Nothing here',
    siteName: 'Parked',
    author: 'someone',
    thumbSrc: 'https://img.example/parked.png',
    ...picture(`meta-${id}.jpg`),
  })
  const id = kept()
  assert.deepEqual(await reread(id), UNCHANGED)
  assert.deepEqual([get(id).account, get(id).imageSource ?? null], ['someone', null])
  assert.deepEqual(jobsLeft(), [])
})

test('a card with no article takes the copy from a page that moved within its own site', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 'New slug', article: article('The same article.') })
  const item = await process1({ fetchedAt: 'x', labelledAt: 'x' })
  assert.deepEqual([item.siteTitle, item.content?.text], ['New slug', 'The same article.'])
})

test('only a read after the first is a re-read, and it knows the card has an article', async () => {
  const seen: unknown[] = []
  web.page = async (_u, _id, opts) => {
    seen.push(opts)
    return NOTHING
  }
  await process1()
  await reread(kept())
  assert.deepEqual(seen, [
    { reread: false, hasArticle: false, video: true },
    { reread: true, hasArticle: true, video: true },
  ])
})

test('a much shorter copy never replaces a longer one', async () => {
  const { id } = add({ fetchedAt: 'x', labelledAt: 'x' })
  setContent(u, id, 'article', `**${'a'.repeat(10_000)}**`)
  const fetch = async (text: string) => {
    web.page = async () => ({ ...NOTHING, article: article(text) })
    queue(id, 'fetch')
    await work()
    return get(id).content?.text
  }
  assert.equal(await fetch('b'.repeat(3_000)), `**${'a'.repeat(10_000)}**`, 'a teaser keeps the article')
  assert.equal(await fetch('c'.repeat(6_000)), 'c'.repeat(6_000), 'a fuller copy replaces it')
  setContent(u, id, 'article', `[${'a'.repeat(4_000)}](https://x.example/${'y'.repeat(8_000)})`)
  assert.equal(await fetch('f'.repeat(2_500)), 'f'.repeat(2_500), 'measured on its words, not its Markdown')
  setContent(u, id, 'page', 'd'.repeat(10_000))
  assert.equal(await fetch('e'.repeat(4_000)), 'd'.repeat(10_000), 'a page’s text is measured as it is')
})

test('a picture that was not kept leaves no reference, and one inside code is the article’s text', async () => {
  const code = '```\n![b](kothai-picture:2)\n```\n\n~~~\n![e](kothai-picture:4)\n~~~'
  const markdown = `![A loaf](kothai-picture:0)\n\n## Rising\n\nThe dough rises.\n\n> ![c](kothai-picture:1)\n\nWrite \`![a](kothai-picture:1)\` for one.\n\n${code}\n\n![d](kothai-picture:3)`
  web.page = async () => ({ ...NOTHING, siteTitle: 't', article: article(markdown) })
  const item = await process1()
  assert.deepEqual(item.content, {
    source: 'article',
    text: `## Rising\n\nThe dough rises.\n\nWrite \`![a](kothai-picture:1)\` for one.\n\n${code}`,
  })
})

test('the page’s author becomes the account when there is none, and its tag lands in the same run', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 't', author: 'Some One' })
  const item = await process1()
  assert.equal(item.account, 'Some One')
  assert.deepEqual(item.tags, ['@some-one', 'topic'])
})

test('an account the person or the export set is never replaced', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 't', author: 'Display Name' })
  assert.equal((await process1({ account: 'handle' })).account, 'handle')
})

test('a dead link is labelled from the title its export gave it', async () => {
  web.page = async () => Promise.reject(httpError(404))
  const item = await process1({ siteTitle: 'Saved in 2014', url: 'https://gone.example/x' })
  assert.match(calls.classify[0].text, /gone\.example[\s\S]*Saved in 2014/)
  assert.equal(item.title, 'Labelled title')
  assert.equal(item.pending, false)
  assert.deepEqual(jobsLeft(), ['fetch failed 1'])
  assert.deepEqual(words('Labelled'), [item.id])
})

test('a site that is down does not hold the item up, and its text is used once it comes back', async () => {
  web.page = async () => Promise.reject(httpError(503))
  const { id } = await process1()
  assert.equal(get(id).title, 'Labelled title')
  assert.deepEqual(jobsLeft(), ['fetch waiting 1'])
  web.page = async () => ({ ...NOTHING, siteText: LONG })
  await work({ now: () => Date.now() + 61_000 })
  assert.equal(calls.classify.length, 2, 'labelled from its address alone the first time')
  assert.ok(calls.classify[1].text.includes(LONG))
  assert.deepEqual(jobsLeft(), [])
})

test('an item deleted while its page is fetched: nothing is written, and its picture is removed', async () => {
  const { id } = add()
  web.page = async () => {
    const saved = picture(`meta-${id}.jpg`)
    deleteItem(u, id)
    return { ...NOTHING, siteTitle: 'late', ...saved }
  }
  queue(id, 'fetch')
  await work()
  assert.equal(getItem(u, id), null)
  assert.ok(!existsSync(path.join(UPLOADS, `meta-${id}.jpg`)))
  assert.equal(calls.classify.length, 0)
  assert.deepEqual(jobsLeft(), [])
})

test('a late picture is not removed when another item has come to use that file', async () => {
  const { id } = add()
  const { id: other } = add({ url: 'https://example.com/b' })
  web.page = async () => {
    const saved = picture('meta-shared.jpg')
    setThumb(u, other, { name: 'meta-shared.jpg', ratio: 1 })
    deleteItem(u, id)
    return { ...NOTHING, ...saved }
  }
  queue(id, 'fetch')
  await work()
  assert.ok(existsSync(path.join(UPLOADS, 'meta-shared.jpg')))
})

// A run whose lease ran out wrote its page over the newer run's, and left that
// run's thumb as a file nothing pointed at.
test('a run whose job was taken over writes nothing on the card', async () => {
  const id = kept()
  queue(id, 'fetch')
  const stale = claim('web', Date.now())
  assert.ok(stale)
  web.page = async () => {
    const later = stale.leaseUntil + 1
    reclaimExpired(later)
    assert.ok(claim('web', later), 'taken by another run')
    const late = article('The article as a slower run read it.')
    return { ...NOTHING, siteTitle: 'Stale', siteText: 'Stale text', article: late, ...picture(`meta-${id}.jpg`) }
  }
  await fetchPage(stale)
  const item = get(id)
  assert.deepEqual(
    [item.title, item.siteTitle, item.siteText, item.siteName, item.content?.text, item.thumb?.name],
    UNCHANGED,
  )
  assert.equal(existsSync(path.join(UPLOADS, `meta-${id}.jpg`)), false, 'its picture is removed')
  assert.deepEqual(jobsLeft(), ['fetch running 1'], 'the other run still has the job')
})

// The lease was renewed inside the write, so its rollback left the run holding a
// lease the database had not kept: fail() took the job for someone else's and
// recorded nothing.
test('a run whose first write fails can still record why', async t => {
  const { id } = add()
  queue(id, 'fetch')
  // A millisecond early, so that a renewed lease cannot equal the claimed one.
  const job = claim('web', Date.now() - 1)
  assert.ok(job)
  web.page = async () => ({ ...NOTHING, siteTitle: 'Bread' })
  db().exec("CREATE TRIGGER full BEFORE UPDATE OF site_title ON items BEGIN SELECT RAISE(ABORT, 'disk full'); END")
  t.after(() => db().exec('DROP TRIGGER full'))
  const error = await fetchPage(job).then(
    () => assert.fail('the write went through'),
    (e: unknown) => e,
  )
  fail(job, error, { transient: true })
  const row = db().prepare('SELECT state, error FROM jobs WHERE id = ?').get(job.id)
  assert.deepEqual([row?.state, row?.error], ['waiting', 'disk full'])
})

// ---- pictures ---------------------------------------------------------------------

test('a picture that was only rate-limited is fetched again later, without the page', async () => {
  model.on = { llm: false, embed: false, vision: false, speech: false }
  web.page = async () => ({ ...NOTHING, siteTitle: 't', thumbSrc: 'https://cdn.example/p.png' })
  const { id } = await process1()
  assert.equal(get(id).imageSource, 'https://cdn.example/p.png')
  assert.deepEqual(jobsLeft(), ['image waiting 0'], 'not asked for again in the same breath')
  web.image = async () => Promise.reject(httpError(429))
  await work({ now: () => Date.now() + 61_000 })
  assert.deepEqual(jobsLeft(), ['image waiting 1'])
  web.image = async (_url, key) => picture(`meta-${key}.jpg`)
  await work({ now: () => Date.now() + 200_000 })
  assert.deepEqual([get(id).thumb?.name, get(id).imageSource], [`meta-${id}.jpg`, null])
  assert.equal(asked.length, 1)
  assert.deepEqual(jobsLeft(), [])
})

test('something that is not a picture is let go', async () => {
  const { id } = add({ imageSource: 'https://cdn.example/p.txt', fetchedAt: 'x', labelledAt: 'x' })
  queue(id, 'image')
  await work()
  assert.equal(get(id).imageSource, null)
  assert.deepEqual(jobsLeft(), [])
})

// Posts: slides come with the fetch (links/post.ts), so what it brings is what
// the card keeps.
const post =
  (names: string[], more: object = {}) =>
  async (_u: string, id: string) => ({
    ...NOTHING,
    ...picture(`meta-${id}.jpg`),
    slides: names.map(n => picture(`meta-${id}-${n}`).thumb),
    ...more,
  })
const uploaded = (name: string) => existsSync(path.join(UPLOADS, name))

test('a carousel fetch stores every slide and marks them checked', async () => {
  web.page = post(['0.jpg', '1.jpg', '2.jpg'])
  const item = await process1({ url: IG })
  const names = ['0.jpg', '1.jpg', '2.jpg'].map(n => `meta-${item.id}-${n}`)
  assert.deepEqual(
    item.slides.map(s => s.name),
    names,
  )
  assert.deepEqual(names.map(uploaded), [true, true, true])
  assert.ok(item.slidesCheckedAt)
})

test('a single-picture post is checked but keeps no deck, and no stray file', async () => {
  web.page = post(['0.jpg'])
  const item = await process1({ url: IG })
  assert.deepEqual([item.slides, Boolean(item.slidesCheckedAt)], [[], true])
  assert.deepEqual([`meta-${item.id}.jpg`, `meta-${item.id}-0.jpg`].map(uploaded), [true, false])
})

test('a link that is not a post leaves slides alone', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 'A page' })
  assert.equal((await process1()).slidesCheckedAt, null)
})

test('a re-read with a new deck removes the files of the old one', async () => {
  web.page = post(['a.jpg', 'b.jpg'])
  const { id } = await process1({ url: IG })
  web.page = post(['c.jpg', 'd.jpg'])
  queue(id, 'fetch')
  await work()
  assert.deepEqual(
    ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'].map(n => uploaded(`meta-${id}-${n}`)),
    [false, false, true, true],
  )
})

// post.ts gives null for a slide that would not download.
const holed = (names: (string | null)[]) => async (_u: string, id: string) => ({
  ...NOTHING,
  slides: names.map(n => n && picture(`meta-${id}-${n}`).thumb),
})

test('a re-read with a failed slide does not shrink the stored deck', async () => {
  web.page = post(['0.jpg', '1.jpg', '2.jpg'])
  const before = await process1({ url: IG })
  web.page = holed(['0.jpg', null, '2.jpg'])
  queue(before.id, 'fetch')
  await work()
  const after = get(before.id)
  assert.deepEqual(
    after.slides.map(s => s.name),
    before.slides.map(s => s.name),
  )
  assert.equal(after.slides.length, 3)
  assert.equal(after.slidesCheckedAt, before.slidesCheckedAt)
})

test('a first fetch with a failed slide keeps what came and is not marked checked', async () => {
  web.page = holed(['0.jpg', null, '2.jpg'])
  const item = await process1({ url: IG })
  assert.deepEqual(
    [item.slides.map(s => s.name), item.slidesCheckedAt],
    [['0.jpg', '2.jpg'].map(n => `meta-${item.id}-${n}`), null],
  )
})

test('a gone post keeps its caption', async () => {
  web.page = async () => {
    throw new YtDlpFailed('gone')
  }
  const item = await process1({ url: IG, siteText: 'old caption' })
  assert.equal(item.siteText, 'old caption')
  assert.deepEqual(
    db()
      .prepare("SELECT state, error FROM jobs WHERE kind = 'fetch'")
      .all()
      .map(r => ({ ...r })),
    [{ state: 'failed', error: 'This post has been removed or made private.' }],
  )
})

test('a thinner re-read changes nothing it lacks', async () => {
  web.page = post(['0.jpg', '1.jpg', '2.jpg'], { siteText: LONG })
  const before = await process1({ url: IG })
  web.page = async () => ({ ...NOTHING })
  queue(before.id, 'fetch')
  await work()
  const after = get(before.id)
  assert.deepEqual(
    [after.siteText, after.thumb?.name, after.slides.map(s => s.name)],
    [LONG, before.thumb?.name, before.slides.map(s => s.name)],
  )
  assert.equal(after.slides.length, 3)
})

test('a TikTok fetch fills the caption and the account', async () => {
  web.page = async () => ({ ...NOTHING, siteText: LONG, author: 'someone' })
  const item = await process1({ url: 'https://www.tiktok.com/@someone/video/7000000000000000000' })
  assert.deepEqual([item.siteText, item.account], [LONG, 'someone'])
})

test('a saved Instagram reel is fetched with video; an opened old one is not', async () => {
  const seen: unknown[] = []
  web.page = async (_u, _id, opts) => {
    seen.push((opts as { video?: boolean }).video)
    return NOTHING
  }
  await process1({ url: IG }, 'fetch', 'save')
  await process1({ url: IG }, 'fetch', 'boot')
  assert.deepEqual(seen, [true, false])
})

test('a fetch that brings a new caption clears extracted_at; one that brings the same does not', async () => {
  model.on = { llm: false, embed: false, vision: false, speech: false }
  const { id } = add({ url: IG, siteText: 'old caption' })
  const extracted = () => patchItem(u, id, { extractedAt: '2026-12-01T00:00:00.000Z' })
  extracted()
  web.page = async () => ({ ...NOTHING, siteText: 'old caption' })
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).extractedAt, '2026-12-01T00:00:00.000Z')
  web.page = async () => ({ ...NOTHING, siteText: 'new caption' })
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).extractedAt, null)
})

test('a save fetch that brings frames clears extracted_at, even for the same video', async () => {
  const { id } = add({ url: IG, siteText: 'same caption', extractedAt: '2026-12-01T00:00:00.000Z' })
  web.page = async () => ({ ...NOTHING, siteText: 'same caption', frames: 3 })
  model.on = { llm: false, embed: false, vision: false, speech: false }
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).extractedAt, null)
})

test('a fetch that brings a new deck clears extracted_at; the same deck read again does not', async () => {
  model.on = { llm: false, embed: false, vision: false, speech: false }
  web.page = post(['a.jpg', 'b.jpg'])
  const { id } = await process1({ url: IG })
  patchItem(u, id, { extractedAt: '2026-12-01T00:00:00.000Z' })
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).extractedAt, '2026-12-01T00:00:00.000Z')
  web.page = post(['c.jpg', 'd.jpg'])
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).extractedAt, null)
})

// ---- extract ----------------------------------------------------------------------

// Frames as a save's fetch leaves them, f-<ms>.jpg, at these seconds.
const frames = (id: string, ...at: number[]) => {
  mkdirSync(framesDir(id), { recursive: true })
  for (const s of at) writeFileSync(path.join(framesDir(id), `f-${String(s * 1000).padStart(5, '0')}.jpg`), `${s}`)
}
const find = (name: string, more: Partial<Extracted> = {}): Extracted => ({
  kind: 'place',
  name,
  city: 'Madinah',
  details: {},
  seenIn: 'caption',
  frame: null,
  ...more,
})
const frameRows = (id: string) =>
  db()
    .prepare("SELECT id, name FROM files WHERE item_id = ? AND role = 'frame' ORDER BY pos")
    .all(id)
    .map(r => ({ id: String(r.id), name: String(r.name) }))
const framesUploaded = (id: string) =>
  readdirSync(UPLOADS)
    .filter(n => n.startsWith(`frame-${id}-`))
    .sort()
const READY = { url: IG, fetchedAt: 'x', siteText: 'Three cafés in Madinah' }

test('a saved reel runs fetch, extract, label, index, and label sees the imageText extract wrote', async () => {
  const order: string[] = []
  web.page = async (_u, id) => {
    order.push('fetch')
    return { ...NOTHING, siteText: 'Watch to the end', ...picture(`meta-${id}.jpg`) }
  }
  model.extract = async () => {
    order.push('extract')
    return { items: [], imageText: 'SIGN: CAFÉ NOOR' }
  }
  model.classify = async () => {
    order.push('label')
    return { type: 'video', category: 'C', title: 'T', summary: 'S', tags: [] }
  }
  model.embed = async () => {
    if (order.at(-1) !== 'index') order.push('index')
    return [1, 0, 0]
  }
  const item = await process1({ url: IG })
  assert.deepEqual(order, ['fetch', 'extract', 'label', 'index'])
  assert.match(calls.classify[0].text, /CAFÉ NOOR/)
  assert.equal(item.imageText, 'SIGN: CAFÉ NOOR')
  assert.deepEqual(
    calls.extract[0].pictures.map(p => p.label),
    ['Cover'],
  )
})

test('extract stores finds, imageText and extracted_at in one change, then its passages', async () => {
  const { id } = add(READY)
  setThumb(u, id, { name: picture('cover.jpg').thumb, ratio: 1 })
  model.extract = async () => ({ items: [find('Café Noor'), find('Bakery Zaid')], imageText: 'three cups' })
  queue(id, 'extract')
  await work()
  const item = get(id)
  assert.deepEqual(
    item.found.map(f => f.name),
    ['Café Noor', 'Bakery Zaid'],
  )
  assert.deepEqual([item.imageText, Boolean(item.extractedAt)], ['three cups', true])
  const found = db().prepare("SELECT found_id FROM passages WHERE item_id = ? AND kind = 'found'").all(id)
  assert.deepEqual(found.map(r => Number(r.found_id)).sort(), item.found.map(f => f.id).sort())
  assert.deepEqual(words('Zaid'), [id])
  assert.deepEqual(words('cups'), [id], 'imageText is searchable, by its image passage')
})

test('only frames that produced a find are kept, as frame files', async () => {
  const { id } = add(READY)
  frames(id, 0, 2, 4, 6, 8)
  model.extract = async () => ({
    items: [
      find('Café Noor', { seenIn: 'video', frame: 2 }),
      find('Noor Sweets', { seenIn: 'video', frame: 2 }),
      find('Bakery Zaid', { seenIn: 'video', frame: 4 }),
      find('From the caption'),
    ],
    imageText: null,
  })
  queue(id, 'extract')
  await work()
  assert.deepEqual(
    calls.extract[0].pictures.map(p => [p.label, p.frame]),
    [1, 2, 3, 4, 5].map(n => [`Frame ${n} at 0:0${(n - 1) * 2}`, n]),
  )
  const rows = frameRows(id)
  assert.deepEqual(
    rows.map(r => r.name),
    [`frame-${id}-2000.jpg`, `frame-${id}-6000.jpg`],
  )
  assert.deepEqual(framesUploaded(id), [`frame-${id}-2000.jpg`, `frame-${id}-6000.jpg`])
  assert.deepEqual(
    get(id).found.map(f => [f.name, f.frameAt, f.frameFile]),
    [
      ['Café Noor', 2, rows[0].id],
      ['Noor Sweets', 2, rows[0].id],
      ['Bakery Zaid', 6, rows[1].id],
      ['From the caption', null, null],
    ],
  )
  assert.equal(existsSync(framesDir(id)), false)
})

// OMDb, as it answered on 2026-12-26's documentation. No key is kept in the tests.
const films = (rows: object[], detail: object = {}) => {
  process.env.KOTHAI_OMDB_KEY = 'a-key'
  const asks: string[] = []
  web.net = async url => {
    const q = new URL(url).searchParams
    asks.push(q.get('s') ?? q.get('i') ?? '')
    return Response.json(q.has('s') ? { Search: rows } : detail)
  }
  web.image = async (url, key) => {
    writeFileSync(path.join(UPLOADS, `meta-${key}.jpg`), url)
    return { thumb: `meta-${key}.jpg`, thumbRatio: 0.67 }
  }
  model.extract = async () => ({
    items: [find('Fences', { kind: 'film', city: null, details: { year: '2016' } }), find('Café Noor')],
    imageText: null,
  })
  return asks
}
const FENCES = { Title: 'Fences', Year: '2016', imdbID: 'tt2671706', Type: 'movie' }

test('a film found gets its IMDb rating, plot and poster, kept with the save', async t => {
  t.after(() => delete process.env.KOTHAI_OMDB_KEY)
  const asks = films([FENCES, { ...FENCES, Title: 'Fences and Walls', imdbID: 'tt1' }], {
    Year: 'N/A',
    Director: 'Denzel Washington',
    imdbRating: '7.2',
    Plot: 'A father.',
    Poster: 'https://pics.example/f.jpg',
  })
  const { id } = add({ ...READY })
  queue(id, 'extract')
  await work()
  const [film, café] = get(id).found
  const [row] = frameRows(id)
  assert.deepEqual(film.details, {
    imdb: 'tt2671706',
    year: '2016',
    director: 'Denzel Washington',
    rating: '7.2',
    plot: 'A father.',
    poster: row.id,
  })
  assert.deepEqual([asks, café.details], [['Fences', 'tt2671706'], {}])
  assert.ok(existsSync(path.join(UPLOADS, row.name)))
})

test('a film that could be two, has no key, or cannot be looked up keeps what the post says', async t => {
  t.after(() => delete process.env.KOTHAI_OMDB_KEY)
  const kept = async () => {
    const { id } = add({ ...READY })
    queue(id, 'extract')
    await work()
    return get(id).found.map(f => [f.name, f.details])
  }
  const asPosted = [
    ['Fences', { year: '2016' }],
    ['Café Noor', {}],
  ]
  films([FENCES, { ...FENCES, imdbID: 'tt9' }])
  assert.deepEqual(await kept(), asPosted)
  films([FENCES])
  web.net = async () => Promise.reject(httpError(401))
  assert.deepEqual(await kept(), asPosted)
  assert.equal(films([FENCES]).length, 0)
  delete process.env.KOTHAI_OMDB_KEY
  web.net = async () => assert.fail('asked without a key')
  assert.deepEqual(await kept(), asPosted)
})

test('a re-extract keeps a removed find removed, case and accents aside, and drops the old frame files nothing points at', async () => {
  const { id } = add(READY)
  frames(id, 0, 2)
  model.extract = async () => ({
    items: [find('Café Noor', { seenIn: 'video', frame: 1 }), find('Bakery Zaid', { seenIn: 'video', frame: 2 })],
    imageText: null,
  })
  queue(id, 'extract')
  await work()
  db().prepare("UPDATE found SET removed_at = 'x' WHERE name = 'Café Noor'").run()
  frames(id, 10, 12)
  model.extract = async () => ({
    items: [find('CAFE NOOR', { seenIn: 'video', frame: 1 }), find('Bakery Zaid', { seenIn: 'video', frame: 2 })],
    imageText: null,
  })
  queue(id, 'extract')
  await work()
  assert.deepEqual(
    get(id).found.map(f => f.name),
    ['Bakery Zaid'],
  )
  assert.deepEqual(
    frameRows(id).map(r => r.name),
    [`frame-${id}-12000.jpg`],
    'not the frame only the removed find came from',
  )
  assert.deepEqual(framesUploaded(id), [`frame-${id}-12000.jpg`])
  const passages = db().prepare("SELECT found_id FROM passages WHERE item_id = ? AND kind = 'found'").all(id)
  assert.deepEqual(
    passages.map(r => Number(r.found_id)),
    get(id).found.map(f => f.id),
    'no passage for the removed find',
  )
})

test('an item deleted while its extract runs stores nothing and leaves no frame files', async () => {
  const { id } = add(READY)
  frames(id, 0)
  model.extract = async () => {
    deleteItem(u, id)
    return { items: [find('Café Noor', { seenIn: 'video', frame: 1 })], imageText: 'late' }
  }
  queue(id, 'extract')
  await work()
  assert.equal(getItem(u, id), null)
  assert.deepEqual(db().prepare('SELECT name FROM found WHERE item_id = ?').all(id), [])
  assert.deepEqual([frameRows(id), framesUploaded(id), existsSync(framesDir(id))], [[], [], false])
})

test('a failed extract keeps its frames for the retry and does not hold up the label', async () => {
  const { id } = add(READY)
  frames(id, 0)
  model.extract = async () => Promise.reject(httpError(500))
  queue(id, 'extract')
  await work()
  assert.equal(get(id).title, 'Labelled title')
  assert.equal(get(id).extractedAt, null)
  assert.ok(existsSync(framesDir(id)))
})

// A picture's file can be gone by the time the call reads it: a frame taken by
// the start-up sweep, a cover lost to a restore.
test('a vanished picture is left out of the call, not a failed extract', async () => {
  const { id } = add(READY)
  frames(id, 0)
  setThumb(u, id, { name: 'never-written.jpg', ratio: 1 })
  model.extract = async () => ({ items: [find('Café Noor')], imageText: null })
  queue(id, 'extract')
  await work()
  assert.deepEqual(
    calls.extract[0].pictures.map(p => p.label),
    ['Frame 1 at 0:00'],
  )
  assert.ok(get(id).extractedAt)
})

// No caption, title or cover: the frames are all there is to read.
test('a video whose frames are all it has is extracted from them', async () => {
  const { id } = add({ url: IG })
  web.page = async () => {
    frames(id, 0, 2)
    return { ...NOTHING, frames: 2 }
  }
  model.extract = async () => ({ items: [], imageText: 'NOOR' })
  queue(id, 'fetch')
  await work()
  assert.deepEqual(
    calls.extract[0]?.pictures.map(p => p.label),
    ['Frame 1 at 0:00', 'Frame 2 at 0:02'],
  )
  assert.equal(get(id).imageText, 'NOOR')
})

test('an import never chains into extract', async () => {
  web.page = async (_u, id) => ({ ...NOTHING, siteText: 'Café Noor', ...picture(`meta-${id}.jpg`) })
  const item = await process1({ url: IG }, 'fetch', 'import')
  assert.deepEqual([calls.extract.length, item.extractedAt, item.title], [0, null, 'Labelled title'])
})

test('a picture-only Instagram post is read from its picture, then labelled', async () => {
  web.page = async (_u, id) => ({ ...NOTHING, ...picture(`meta-${id}.jpg`) })
  model.extract = async () => ({ items: [], imageText: 'DON’T do this in Tokyo' })
  const item = await process1({ url: IG })
  assert.equal(item.imageText, 'DON’T do this in Tokyo')
  assert.match(calls.classify[0]?.text ?? '', /Tokyo/)
})

test('with vision off and llm on, extract runs on text and writes no imageText', async () => {
  model.on.vision = false
  const { id } = add({ ...READY, imageText: 'kept from before' })
  setThumb(u, id, { name: picture('cover.jpg').thumb, ratio: 1 })
  model.extract = async () => ({ items: [find('Café Noor')], imageText: 'made up' })
  queue(id, 'extract')
  await work()
  assert.deepEqual(calls.extract[0].pictures, [])
  assert.deepEqual(
    [get(id).imageText, get(id).found.length, Boolean(get(id).extractedAt)],
    ['kept from before', 1, true],
  )
})

test('Re-tag queues label, never extract, and Re-tag everything likewise', async () => {
  const { id } = add({ ...READY, labelledAt: 'x' })
  setThumb(u, id, { name: picture('cover.jpg').thumb, ratio: 1 })
  const image = add({ type: 'image', url: null, imageText: 'a sign', labelledAt: 'x' }).id
  setOriginal(u, image, picture('orig.png').thumb)
  relabel(u, id)
  relabel(u, image)
  await work()
  relabelAll(u)
  await work()
  assert.equal(calls.extract.length, 0)
  assert.equal(calls.classify.length, 4)
})

test('the backlog offer counts saves owed a label, and no longer reads extracted_at', () => {
  add({ ...READY, id: 'labelled', labelledAt: 'x' })
  setThumb(u, 'labelled', { name: 'cover.jpg', ratio: 1 })
  add({ ...READY, id: 'unlabelled', url: 'https://x/1' })
  assert.equal(backlog(u).count, 1)
})

// ---- old saves ---------------------------------------------------------------------

const REEL = 'https://www.instagram.com/reel/BBB222/'
const old = (more: object = {}) => {
  const { id } = add({ ...READY, url: REEL, type: 'video', labelledAt: 'x', title: 'As it was', ...more })
  setThumb(u, id, { name: picture('cover.jpg').thumb, ratio: 1 })
  return id
}

test('an old save is read when it is opened, once, and Look can still see its video', async () => {
  model.extract = async () => ({ items: [find('Café Noor')], imageText: 'a sign' })
  const id = old()
  assert.equal(await readOnOpening(u, id), true)
  assert.equal(await readOnOpening(u, id), false, 'it is on its way')
  await work()
  const item = get(id)
  assert.deepEqual(
    item.found.map(f => f.name),
    ['Café Noor'],
  )
  assert.deepEqual([Boolean(item.glancedAt), item.extractedAt, item.title], [true, null, 'As it was'])
  assert.equal(calls.classify.length, 0, 'nobody asked for new labels')
  assert.equal(await readOnOpening(u, id), false)
  assert.equal(calls.extract.length, 1)
})

// Every old save was read on its first opening, whatever it was: a story, a joke.
test('an old save that names nothing is not read when opened, and is not asked of twice', async () => {
  const id = old({ title: 'A joke' })
  const other = old({ url: 'https://www.instagram.com/reel/CCC333/', title: 'Ten cafés' })
  model.rerank = async (_q, all) => all.filter(c => c.title === 'Ten cafés').map(c => c.n)
  const before = get(id)
  assert.equal(await readOnOpening(u, id), false)
  assert.deepEqual([get(id).likely, get(other).likely, calls.rerank.length], [false, true, 1])
  assert.deepEqual([get(id).rev, get(id).updatedAt], [before.rev, before.updatedAt], 'no device fetches it again')
  assert.equal(progress(u).old, 1, 'nor is it offered in Settings')
  assert.equal(await readOnOpening(u, id), false)
  assert.equal(await readOnOpening(u, other), true)
  assert.equal(calls.rerank.length, 1)
  await work()
  assert.equal(calls.extract.length, 1)
})

test('the rest are sorted after the one opened, thirty at a time', async () => {
  const ids = Array.from({ length: 70 }, (_, i) => old({ url: `https://a.example/${i}`, type: 'link' }))
  await readOnOpening(u, ids[0])
  assert.ok(calls.rerank[0].length === 30 && get(ids[0]).likely, 'the one opened is among the first')
  while (ids.some(id => get(id).likely === null)) await new Promise(r => setTimeout(r, 2))
  assert.deepEqual(
    calls.rerank.map(c => c.length),
    [30, 30, 10],
  )
})

test('a sort that fails reads nothing, and is asked again at the next opening', async () => {
  const id = old()
  const answers = [Promise.reject(httpError(500)), Promise.resolve(null), Promise.resolve([1])]
  model.rerank = () => answers.shift() ?? Promise.resolve([])
  for (const read of [false, false, true]) assert.equal(await readOnOpening(u, id), read)
})

test('one with nothing more to fetch is read for good', async () => {
  const id = old({ url: 'https://a.example/post', type: 'link' })
  await readOnOpening(u, id)
  await work()
  assert.deepEqual([Boolean(get(id).extractedAt), get(id).glancedAt], [true, null])
})

test('an old carousel is read by its slides, once they have come', async () => {
  const id = old({ url: IG, type: 'link' })
  assert.equal(await readOnOpening(u, id), false, 'its cover is not the post')
  web.page = async () => ({ ...NOTHING, slides: [picture('s1.jpg').thumb, picture('s2.jpg').thumb] })
  queue(id, 'fetch', 'opened')
  await work()
  assert.deepEqual(
    calls.extract.at(-1)?.pictures.map(p => p.label),
    ['Slide 1', 'Slide 2'],
  )
  assert.deepEqual([Boolean(get(id).extractedAt), get(id).title, calls.classify.length], [true, 'As it was', 0])
})

test('all the old saves are read when asked, and then there are none to offer', async () => {
  const ids = [old(), old({ url: 'https://www.tiktok.com/video/7358960364039556394' })]
  add({ ...READY, id: 'empty', url: 'https://a.example/x', labelledAt: 'x', siteText: null, siteTitle: null })
  assert.equal(progress(u).old, 3)
  assert.equal(readBacklog(u, true).queued, 2)
  assert.equal(progress(u).old, 0)
  await work()
  assert.equal(calls.extract.length, 2)
  assert.ok(ids.every(id => get(id).glancedAt))
  assert.equal(progress(u).old, 0, 'one with nothing to read is not offered again')
})

test('a card pulled down is fetched, looked through and labelled again, and keeps tags a person chose', async () => {
  const id = old({ tags: ['mine'], tagsEdited: true, extractedAt: 'x', fetchedAt: 'x' })
  web.page = async () => ({ ...NOTHING, siteText: LONG })
  relabel(u, id, true)
  await work()
  assert.deepEqual([calls.extract.length, calls.classify.length], [1, 1])
  assert.deepEqual([get(id).tags, Boolean(get(id).extractedAt)], [['mine'], true])
})

// ---- label ------------------------------------------------------------------------

test('an Instagram post waits for its caption, then is labelled once from it and its hashtags', async () => {
  web.page = async () => ({ ...NOTHING, siteText: `${LONG} #Lisbon #lisbon #travel` })
  const item = await process1({ url: IG, account: 'someone', tags: ['instagram'] })
  assert.equal(calls.classify.length, 1)
  assert.ok(calls.classify[0].text.includes(LONG))
  assert.deepEqual(calls.classify[0].candidateTags, ['lisbon', 'travel'])
  assert.deepEqual(item.tags, ['@someone', 'topic'])
})

test('an Instagram post is never labelled from its address alone', async () => {
  for (const page of [async () => NOTHING, async () => Promise.reject(httpError(429))]) {
    await reset()
    web.page = page
    const item = await process1({ url: IG, title: '@someone · Post', account: 'someone', tags: ['instagram'] })
    assert.equal(calls.classify.length, 0)
    assert.equal(item.title, '@someone · Post', 'it keeps the title its import gave it')
    assert.deepEqual(item.tags, ['@someone', 'instagram'], 'and gets its account tag')
    assert.equal(item.pending, false)
    assert.deepEqual(words('someone'), [item.id])
  }
})

// Its address says nothing, and with no vision model nothing reads its picture.
test('an Instagram post with only a picture is not labelled from its address', async () => {
  model.on.vision = false
  web.page = async (_u, id) => ({ ...NOTHING, ...picture(`meta-${id}.jpg`) })
  const item = await process1({ url: IG })
  assert.deepEqual([calls.classify.length, item.labelledAt], [0, null])
})

test('a tag edit made while the model was reading wins over the model’s tags', async () => {
  const { id } = add({ tags: ['old'] })
  model.classify = async () => {
    setTags(u, id, ['mine'], { edited: true })
    return { type: 'video', category: 'C', title: 'Better title', summary: 'S', tags: ['theirs'] }
  }
  queue(id, 'label')
  await work()
  const item = get(id)
  assert.deepEqual([item.tags, item.title, item.type], [['mine'], 'Better title', 'video'])
})

// The model only tells a link from a video. Its answer made every saved note,
// image and PDF a link the moment it was labelled, and its card with it.
test('an image or a PDF keeps its type through labelling', async () => {
  for (const type of ['image', 'pdf'] as const) {
    const { id } = add({ type, url: null, imageText: 'words read off it' })
    queue(id, 'label')
    await work()
    assert.deepEqual([get(id).type, get(id).title], [type, 'Labelled title'], type)
  }
})

// The model was handed an empty string for a note, made up a title, summary
// and tags from nothing, and the made-up title replaced the note's first line.
test('a note is labelled from what it says, and keeps its first line as its title', async () => {
  const { id } = add({ type: 'note', url: null, title: 'Shopping', note: 'Shopping\n- eggs\n- ouagadougou' })
  queue(id, 'label')
  await work()
  assert.match(calls.classify[0]?.text ?? '', /ouagadougou/)
  assert.deepEqual([get(id).type, get(id).title, get(id).summary], ['note', 'Shopping', 'S'])
})

test('tags an import brought are the person’s own and are kept', async () => {
  const item = await process1({ tags: ['mine'], tagsEdited: true })
  assert.deepEqual(item.tags, ['mine'])
  assert.equal(item.title, 'Labelled title')
})

test('labelling files the item in the spaces whose rule it now matches', async () => {
  const space = spaces.create(u, { name: 'Topics', tags: ['topic'] })
  const item = await process1()
  assert.deepEqual(spaces.get(u, space.id)?.itemIds, [item.id])
})

test('the model is offered the library’s most used tags, and a new one snaps to its equal', async () => {
  for (const n of [1, 2]) add({ url: `https://x/${n}`, tags: ['recipes', n === 1 ? 'rare' : 'Recipes'] })
  model.embed = async text => (/recipes|cooking/.test(text) ? [1, 0, 0] : [0, 1, 0])
  for (const r of db().prepare('SELECT id FROM items').all()) queue(String(r.id), 'index')
  await work()
  model.classify = async () => ({ type: 'link', category: 'C', title: 'T', summary: 'S', tags: ['cooking'] })
  const item = await process1()
  assert.equal(calls.classify[0].knownTags?.[0], 'recipes', 'counted whatever case it was written in')
  assert.deepEqual(item.tags, ['recipes'])
})

test('a model that is down costs the item nothing: it is found by its words, and labelled later', async () => {
  model.classify = async () => Promise.reject(new FeatureDisabledError('llm', { code: 'circuit_open' }))
  const { id } = await process1({ title: 'Zanzibar' })
  assert.deepEqual(words('Zanzibar'), [id])
  assert.equal(get(id).pending, false)
  assert.deepEqual(jobsLeft(), ['label waiting 0'])
  model.classify = async () => ({ type: 'link', category: 'C', title: 'Back', summary: 'S', tags: [] })
  await work({ now: () => Date.now() + 61_000 })
  assert.equal(get(id).title, 'Back')
})

test('a role switched off after its job was queued runs nothing and leaves nothing behind', async () => {
  model.on = { llm: false, embed: false, vision: false, speech: false }
  const { id } = add()
  queue(id, 'label')
  queue(id, 'extract')
  await work()
  assert.deepEqual([calls.classify.length, calls.extract.length, get(id).labelledAt], [0, 0, null])
  assert.deepEqual(jobsLeft(), [])
})

// ---- YouTube -------------------------------------------------------------------------

test('a video’s transcript is its text, not the page around it, and needs no model', async () => {
  model.on = { llm: false, embed: false, vision: false, speech: false }
  web.page = async () => ({ ...NOTHING, siteTitle: 'A talk', article: article('player chrome') })
  web.captions = async () => ({ text: 'never gonna give you up', done: true })
  const item = await process1({ url: YT })
  assert.deepEqual(item.content, { source: 'transcript', text: 'never gonna give you up' })
  assert.deepEqual(words('gonna'), [item.id])
})

test('a video without captions is done; one whose captions failed for now is asked again', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 'A talk' })
  const none = await process1({ url: YT })
  assert.ok(none.fetchedAt)
  assert.deepEqual(jobsLeft(), [])
  web.captions = async () => ({ text: null, done: false })
  const { id } = await process1({ url: `${YT}&t=1` })
  assert.equal(get(id).siteTitle, 'A talk', 'what did arrive is kept')
  assert.equal(get(id).title, 'Labelled title')
  assert.deepEqual(jobsLeft(), ['fetch waiting 1'])
  web.captions = async () => ({ text: 'strangers to love', done: true })
  await work({ now: () => Date.now() + 61_000 })
  assert.deepEqual(words('strangers'), [id])
})

test('only YouTube is asked for captions', async () => {
  let n = 0
  web.captions = async () => {
    n++
    return { text: null, done: true }
  }
  await process1()
  assert.equal(n, 0)
})

test('what a page says is found while its label is still waiting', async () => {
  model.on.embed = false
  web.page = async () => ({ ...NOTHING, siteTitle: 't', article: article('All about Ouagadougou.') })
  let found: unknown[] = []
  model.classify = async () => {
    found = words('Ouagadougou')
    return { type: 'link', category: 'C', title: 'T', summary: 'S', tags: [] }
  }
  const { id } = await process1()
  assert.deepEqual(found, [id])
})

test('a word inside text written without spaces is found', async () => {
  const { id } = await process1({ note: '使用React开发' })
  assert.deepEqual(words('React'), [id])
  assert.equal(
    db().prepare("SELECT text FROM passages WHERE item_id = ? AND kind = 'note'").get(id)?.text,
    '使用React开发',
    'and the text itself is as it was written',
  )
})

// SQLite gives a deleted passage's number to the next one.
test('a vector that arrives late is never given to the passage that took the number', async () => {
  const apple = add({ title: 'APPLE pie', fetchedAt: 'x', labelledAt: 'x' }).id
  let zebra = ''
  model.embed = async text => {
    if (!text.includes('APPLE')) return [0, 1, 0]
    deleteItem(u, apple)
    zebra = add({ url: 'https://x/zebra', title: 'zebra', fetchedAt: 'x', labelledAt: 'x' }).id
    writeWords(u, zebra)
    return [1, 0, 0]
  }
  queue(apple, 'index')
  await work()
  assert.equal(vectors(), 0)
  queue(zebra, 'index')
  await work()
  assert.equal(calls.embed.filter(t => t.includes('zebra')).length, 1)
  assert.equal(vectors(), 1)
})

test('what the page said is found even when its captions have to be asked for again', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 'Ouagadougou street food' })
  web.captions = async () => ({ text: null, done: false })
  let found: unknown[] = []
  model.classify = async () => {
    found = words('Ouagadougou')
    return { type: 'video', category: 'C', title: 'T', summary: 'S', tags: [] }
  }
  const { id } = await process1({ url: YT })
  assert.deepEqual(found, [id])
})

test('a library that arrived without words is found by them before any job runs', () => {
  const ids = ['Zanzibar', 'Zanzibar too'].map((title, i) => add({ url: `https://x/${i}`, title }).id)
  deleteItem(u, add({ title: 'Zanzibar gone' }).id)
  writeMissingWords(u)
  assert.deepEqual(words('Zanzibar').sort(), ids.sort())
})

// ---- index ---------------------------------------------------------------------------

test('only what changed is embedded again', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 't', article: article('The article.') })
  const { id } = await process1()
  calls.embed.length = 0
  patchItem(u, id, { note: 'for mum' })
  queue(id, 'index', 'tag-edit')
  await work()
  assert.deepEqual(calls.embed, ['for mum'])
  assert.equal(vectors(), 3)
  patchItem(u, id, { note: '' })
  queue(id, 'index', 'tag-edit')
  await work()
  assert.equal(vectors(), 2, 'a passage that is gone takes its vector and words with it')
  assert.deepEqual(words('mum'), [])
})

test('an item changed while it is being indexed is indexed again', async () => {
  const { id } = add({ title: 'first', fetchedAt: 'x', labelledAt: 'x' })
  let once = true
  model.embed = async () => {
    if (once) patchItem(u, id, { title: 'second' })
    once = false
    return [1, 0, 0]
  }
  queue(id, 'index')
  await work()
  assert.deepEqual(words('second'), [id])
  assert.deepEqual(words('first'), [])
})

test('one passage the endpoint refuses does not cost the others their vectors', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 't', article: article('refuse me') })
  model.embed = async text => {
    if (text === 'refuse me') throw Object.assign(new Error('too long'), { transient: false, code: 'bad_request' })
    return [1, 0, 0]
  }
  const { id } = await process1({ note: 'mine' })
  assert.equal(vectors(), 2)
  assert.deepEqual(words('refuse'), [id], 'and words find it all the same')
  assert.deepEqual(jobsLeft(), ['index failed 1'])
})

// 'boot' is also the fetch an open of an old post sets off (routes/items.ts).
test('work Kothai starts by itself never has a model read what was saved before', async () => {
  web.page = async (_u, id) => ({ ...NOTHING, siteText: 'hi', ...picture(`meta-${id}.jpg`) })
  const item = await process1({ title: 'Saved long ago', url: IG }, 'fetch', 'boot')
  assert.ok(item.fetchedAt)
  assert.deepEqual([calls.classify.length, calls.extract.length, item.extractedAt], [0, 0, null])
  assert.equal(item.title, 'Saved long ago')
  assert.equal(item.siteText, 'hi')
  assert.equal(vectors(), 1)
})

// ---- timing that only goes wrong now and then ------------------------------------------

test('with the embedding model out of reach, a whole moved library is still found by its words', async () => {
  // More items than run at once: put off together, the same first four were
  // tried every minute and the rest were never reached.
  model.on = { llm: false, embed: true, vision: false, speech: false }
  model.embed = async () => Promise.reject(new FeatureDisabledError('embed', { code: 'circuit_open' }))
  const ids = Array.from({ length: 30 }, (_, i) => add({ url: `https://x/${i}`, title: 'Zanzibar', fetchedAt: 'x' }).id)
  for (const id of ids) queue(id, 'index', 'boot')
  await work()
  assert.deepEqual(words('Zanzibar').sort(), ids.sort())
  assert.equal(jobsLeft().length, 30, 'and their vectors are still owed')
})

test('re-tagging an item whose first fetch after an upgrade is still waiting does label it', async () => {
  const { id } = add({ title: 'Saved long ago', tags: ['mine'], tagsEdited: true })
  queue(id, 'fetch', 'boot')
  relabel(u, id)
  await work()
  assert.deepEqual([get(id).title, get(id).tags], ['Labelled title', ['topic']])
  assert.ok(get(id).labelledAt)
})

test('re-tagging after a failure shows the item as in progress again', async () => {
  model.classify = async () => Promise.reject(httpError(500))
  const { id } = await process1()
  assert.equal(get(id).pending, false)
  assert.equal(relabel(u, id)?.pending, true)
})

test('an item whose index once failed is indexed again when it changes', async () => {
  model.embed = async () =>
    Promise.reject(Object.assign(new Error('refused'), { transient: false, code: 'bad_request' }))
  const { id } = await process1()
  assert.deepEqual(jobsLeft(), ['index failed 1'])
  model.classify = async () => ({ type: 'link', category: 'C', title: 'Zanzibar holiday', summary: 'S', tags: [] })
  relabel(u, id)
  await work()
  assert.deepEqual(words('Zanzibar'), [id])
})

test('a page that lands while the item is being labelled from its address gets it labelled again', async () => {
  const { id } = add({ fetchTries: 1 })
  let once = true
  model.classify = async () => {
    if (once) patchItem(u, id, { siteTitle: 'Real page', fetchedAt: 'x' })
    once = false
    return { type: 'link', category: 'C', title: 'T', summary: 'S', tags: [] }
  }
  queue(id, 'label')
  await work()
  assert.equal(calls.classify.length, 2)
  assert.match(calls.classify[1].text, /Real page/)
  assert.ok(get(id).labelledAt)
})

// ---- key points -----------------------------------------------------------------

// An item whose text is already got and labelled, taken through what is left.
const reading = async (
  source: 'article' | 'file' | 'captions' | 'transcript',
  text: string,
  more: Partial<NewItem> = {},
) => {
  const { id } = add({ fetchedAt: 'x', labelledAt: 'x', ...more })
  setContent(u, id, source, text)
  queue(id, 'points')
  await work()
  return id
}
const owed = (id: string) => nextSteps(get(id), model.on, { extract: false })

test('a 3,000-character article is owed points after its label', async () => {
  const { id } = add({ fetchedAt: 'x' })
  setContent(u, id, 'article', 'a'.repeat(3_000))
  assert.deepEqual(owed(id), ['label', 'points', 'index'])
  queue(id, 'label')
  await work()
  assert.deepEqual([get(id).points, calls.classify.length, calls.points.length], ['One.\nTwo.\nThree.', 1, 1])
  assert.ok(get(id).pointedAt)
  assert.deepEqual(owed(id), ['index'])
  assert.deepEqual(words('Three'), [id])
})

test('a 2,999-character article and a reel are not', async () => {
  // Counted on its words: the Markdown is well over, the text one short.
  const short = await reading('article', `**${'a'.repeat(2_999)}**`)
  const reel = await reading('captions', 'a'.repeat(5_000), { url: 'https://www.instagram.com/reel/abc/' })
  assert.deepEqual([owed(short), owed(reel), calls.points.length], [['index'], ['index'], 0])
})

test('a long PDF is owed points, and none with no language model', async () => {
  const id = await reading('file', 'a'.repeat(3_000), { type: 'pdf', url: null })
  assert.equal(calls.points.length, 1)
  setContent(u, id, 'file', 'b'.repeat(3_000))
  assert.deepEqual(owed(id), ['points', 'index'])
  model.on.llm = false
  assert.deepEqual(owed(id), ['index'])
})

test('a transcript is owed points, counted on its words', async () => {
  const id = await reading('transcript', `[0:00] ${'a'.repeat(3_000)}`, { type: 'video', url: YT })
  assert.equal(calls.points.length, 1)
  assert.deepEqual(owed(id), ['index'])
})

test('the call reads at most 12,000 characters', async () => {
  await reading('article', `**${'a'.repeat(20_000)}**`)
  assert.deepEqual(calls.points, ['a'.repeat(12_000)])
})

// A talk's point is as likely to come in its last ten minutes as in its first.
const talk = (minutes: number) =>
  transcriptOf(
    Array.from({ length: minutes }, (_, i) => ({
      at: i * 60,
      text:
        i === minutes - 1 ? 'And that is why the zebra has stripes.' : `Minute ${i}. ${'So it goes on. '.repeat(40)}`,
    })),
  )

test('a transcript’s title and points are written from all of it', async () => {
  const { id } = add({
    type: 'video',
    url: YT,
    fetchedAt: 'x',
    siteTitle: 'A talk',
    siteText: 'About it. '.repeat(500),
  })
  setContent(u, id, 'transcript', talk(100))
  queue(id, 'label')
  await work()
  assert.ok(get(id).labelledAt)
  const [{ text }] = calls.classify
  assert.ok(text.length <= 3_000 && text.includes('zebra') && text.includes('Minute 0.'), 'the label’s 3,000')
  assert.ok(text.startsWith(`${YT}\n\nA talk`))
  assert.equal(calls.points[0], plainText(talk(100)), 'the points read it whole')
})

test('a model on this machine is given a transcript in parts, 12,000 characters at most', async t => {
  process.env.KOTHAI_AI_BASE_URL = 'http://ollama:11434/v1'
  t.after(() => delete process.env.KOTHAI_AI_BASE_URL)
  await reading('transcript', talk(100), { type: 'video', url: YT })
  assert.ok(calls.points[0].length <= 12_000)
  assert.ok(calls.points[0].includes('zebra'))
})

test('an article is still read from its opening alone', async () => {
  const { id } = add({ fetchedAt: 'x' })
  setContent(u, id, 'article', `${'So it goes on. '.repeat(4_000)}zebra`)
  queue(id, 'label')
  await work()
  assert.ok(calls.classify[0].text.includes('zebra'), 'the prompt cuts it (ai/prompts.ts)')
  assert.equal(calls.points[0].length, 12_000)
})

// Left unmarked, a model that answered too little was asked again for ever.
test('an answer with too few points is not asked for again', async () => {
  model.points = async () => []
  const id = await reading('article', 'a'.repeat(3_000))
  assert.deepEqual([get(id).points, calls.points.length], ['', 1])
  assert.ok(get(id).pointedAt)
})

test('points written from text that changed meanwhile are not marked done', async () => {
  const { id } = add({ fetchedAt: 'x', labelledAt: 'x' })
  setContent(u, id, 'article', 'a'.repeat(3_000))
  let marked: string | null | undefined
  model.points = async text => {
    if (text.startsWith('a')) setContent(u, id, 'article', 'b'.repeat(3_000))
    else marked = get(id).pointedAt
    return [`${text[0]} one.`, 'Two.', 'Three.']
  }
  queue(id, 'points')
  await work()
  assert.equal(marked, null, 'the first answer marked nothing')
  assert.deepEqual([calls.points.length, get(id).points], [2, 'b one.\nTwo.\nThree.'])
})

// Nothing would ever write over them: a short text is owed no points.
test('an article re-fetched to a short text ends with no points', async () => {
  const id = await reading('article', 'a'.repeat(3_500))
  assert.ok(get(id).points)
  web.page = async () => ({ ...NOTHING, article: article('b'.repeat(2_000)) })
  queue(id, 'fetch')
  await work()
  assert.deepEqual([get(id).content?.text, get(id).points, get(id).pointedAt], ['b'.repeat(2_000), '', null])
  assert.deepEqual([calls.points.length, words('Three')], [1, []])
})

// Captions are long enough, but points are only written for an article or a
// PDF: kept, they would be the old article's, above a transcript.
test('an article replaced by another kind of text ends with no points', async () => {
  const id = await reading('article', 'a'.repeat(3_500))
  assert.ok(get(id).points)
  setContent(u, id, 'captions', 'b'.repeat(5_000))
  queue(id, 'fetch')
  await work()
  assert.deepEqual([get(id).content?.source, get(id).points, get(id).pointedAt], ['captions', '', null])
  assert.deepEqual([calls.points.length, words('Three')], [1, []])
})

// ---- podcasts -------------------------------------------------------------------

const EPISODE = 'https://show.example/episodes/sleep'
const AUDIO = { url: 'https://cdn.example/a.mp3', seconds: 2218, notes: 'Show notes.' }

test('an episode’s audio is kept with it, and stays when a later read finds none', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 'Sleep', siteText: 'Show notes.', audio: AUDIO })
  const { id } = await process1({ url: EPISODE })
  assert.deepEqual([get(id).audioUrl, get(id).audioSeconds, get(id).audioNote], [AUDIO.url, 2218, null])
  web.page = async () => ({ ...NOTHING, siteTitle: 'Sleep', audio: null })
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).audioUrl, AUDIO.url)
})

test('the page is on the card while its audio has to be asked for again', async () => {
  web.page = async () => ({ ...NOTHING, siteTitle: 'Sleep', audio: null, audioLater: true })
  const { id } = await process1({ url: EPISODE })
  assert.equal(get(id).siteTitle, 'Sleep')
  assert.deepEqual(jobsLeft(), ['fetch waiting 1'])
  web.page = async () => ({ ...NOTHING, siteTitle: 'Sleep', audio: AUDIO })
  await work({ now: () => Date.now() + 61_000 })
  assert.equal(get(id).audioUrl, AUDIO.url)
})

test('a transcript is not replaced by its page’s article', async () => {
  const { id } = add({ url: EPISODE, fetchedAt: 'x' })
  setContent(u, id, 'transcript', '[0:00] what was said')
  web.page = async () => ({ ...NOTHING, article: article('b'.repeat(5_000)), audio: AUDIO })
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).content?.source, 'transcript')
})
