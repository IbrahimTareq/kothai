// An article's pictures, kept with it: downloaded through the same guard as
// pages, shrunk, stored beside the item, and pointed at from its Markdown, so
// the article still reads after its site is gone.
//
// The pictures come from a real local HTTP server. The guard in front of it is
// the real one, told that pics.example is a public address and sent on to the
// server; any other address it is given is checked as it would be in use.
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import sharp from 'sharp'
import { add, get, guardedFetch, NOTHING, queue, reset, u, UPLOADS, web, work } from '../../helpers/work.ts'
import { record } from '../../helpers/http.ts'

const { call } = await import('../../helpers/call.ts')
const { deleteItem, setContent } = await import('../../../apps/server/core/db/items.ts')
const { db } = await import('../../../apps/server/core/db/open.ts')
const { plainText } = await import('../../../apps/server/links/article.ts')
const { savePictures } = await import('../../../apps/server/links/pictures.ts')

const solid = (width: number, height: number, alpha = 1) =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 80, b: 40, alpha } } })
    .png()
    .toBuffer()
// Noise does not compress: a picture of about `mb` megabytes on the wire.
const heavy = (mb: number) => {
  const side = Math.round(Math.sqrt((mb * 1024 * 1024) / 3))
  const raw = Buffer.alloc(side * side * 3)
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24
  return sharp(raw, { raw: { width: side, height: side, channels: 3 } })
    .png({ compressionLevel: 0 })
    .toBuffer()
}

// What each path answers, and every path asked for, in order.
let routes: Record<string, { type?: string; body: Buffer | string; status?: number; delayMs?: number }> = {}
const requested: string[] = []
const server = createServer((req, res) => {
  requested.push(req.url ?? '')
  const r = routes[req.url ?? '']
  if (!r) return void res.writeHead(404).end()
  setTimeout(
    () => res.writeHead(r.status ?? 200, { 'content-type': r.type ?? 'image/png' }).end(r.body),
    r.delayMs ?? 0,
  )
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
after(() => server.close())

const PICS = 'http://pics.example'
const lookup = async (host: string) => {
  if (host === 'pics.example') return [{ address: '93.184.216.34', family: 4 }]
  if (host === 'inside.example') return [{ address: '10.0.0.5', family: 4 }]
  throw Object.assign(new Error(`no such host ${host}`), { code: 'ENOTFOUND' })
}

beforeEach(async () => {
  await reset()
  routes = {}
  requested.length = 0
  web.net = (url, init) =>
    guardedFetch(url, init, { lookup, fetchImpl: (to, i) => fetch(String(to).replace(PICS, origin), i) })
})

const PROSE = 'The dough rises overnight in a cool kitchen, and is shaped at dawn.'
const article = (markdown: string, srcs: string[]) => ({
  markdown,
  text: plainText(markdown),
  pictures: srcs.map((src, n) => ({ src, alt: `picture ${n}` })),
})
// An article of PROSE with each picture on its own line after it.
const withLines = (srcs: string[]) =>
  article([PROSE, ...srcs.map((_, n) => `![picture ${n}](kothai-picture:${n})`)].join('\n\n'), srcs)

async function fetchArticle(id: string, a: ReturnType<typeof article>) {
  web.page = async () => ({ ...NOTHING, siteTitle: 'Bread', article: a })
  queue(id, 'fetch')
  await work()
  return get(id)
}
const inline = (id: string) =>
  db()
    .prepare("SELECT id, name FROM files WHERE item_id = ? AND role = 'inline' ORDER BY pos")
    .all(id)
    .map(r => ({ id: String(r.id), name: String(r.name), as: String(r.name).replace(/-[0-9a-f]{8}-(\d+)\./, '-$1.') }))
// Every file named for the item, whether or not a row refers to it.
const onDisk = (id: string) => readdirSync(UPLOADS).filter(n => n.startsWith(`inline-${id}-`))
const linked = (text: string) => [...text.matchAll(/\/api\/v1\/files\/([\w-]+)\)/g)].map(m => m[1])

test('an article’s pictures are stored and its Markdown points at them', async () => {
  routes = { '/loaf.png': { body: await solid(3000, 1500) }, '/logo.png': { body: await solid(400, 400, 0.5) } }
  const { id } = add()
  const item = await fetchArticle(id, withLines([`${PICS}/loaf.png`, `${PICS}/logo.png`]))
  const files = inline(id)
  assert.deepEqual(
    files.map(f => f.as),
    [`inline-${id}-0.jpg`, `inline-${id}-1.png`],
  )
  assert.deepEqual(item.content, {
    source: 'article',
    text: `${PROSE}\n\n![picture 0](/api/v1/files/${files[0].id})\n\n![picture 1](/api/v1/files/${files[1].id})`,
  })
  const loaf = await sharp(readFileSync(path.join(UPLOADS, files[0].name))).metadata()
  assert.deepEqual([loaf.format, loaf.width, loaf.height], ['jpeg', 1440, 720], 'shrunk to 1,440 px')
  const logo = await sharp(readFileSync(path.join(UPLOADS, files[1].name))).metadata()
  assert.deepEqual([logo.format, logo.width, logo.hasAlpha], ['png', 400, true], 'see-through stays PNG')
})

test('pictures go through the same guard as pages', async () => {
  routes = { '/ok.png': { body: await solid(10, 10) }, '/secret.png': { body: await solid(10, 10) } }
  const { id } = add()
  const srcs = [
    `${origin}/secret.png`,
    'http://169.254.169.254/latest/meta-data/x.png',
    'http://inside.example/secret.png',
    `${PICS}/ok.png`,
  ]
  const item = await fetchArticle(id, withLines(srcs))
  assert.deepEqual(requested, ['/ok.png'], 'nothing else was asked for')
  assert.deepEqual(
    inline(id).map(f => f.as),
    [`inline-${id}-3.jpg`],
  )
  assert.equal(item.content?.text, `${PROSE}\n\n![picture 3](/api/v1/files/${inline(id)[0].id})`)
})

test('a picture that fails, is too large or is not an image is left out', async () => {
  routes = {
    '/ok.png': { body: await solid(10, 10) },
    '/gone.png': { status: 500, body: '' },
    '/huge.png': { body: Buffer.alloc(5 * 1024 * 1024 + 1) },
    '/page.png': { type: 'text/html', body: await solid(10, 10) },
    '/broken.png': { body: 'not a picture at all' },
  }
  const { id } = add()
  const srcs = ['/ok.png', '/gone.png', '/huge.png', '/page.png', '/broken.png'].map(p => `${PICS}${p}`)
  const item = await fetchArticle(id, withLines(srcs))
  assert.deepEqual(linked(item.content?.text ?? ''), [inline(id)[0].id])
  assert.equal(inline(id)[0].as, `inline-${id}-0.jpg`)
  assert.equal(requested.filter(p => p === '/gone.png').length, 1, 'never asked again on its own')
})

test('downloads stop at 10 MB or the time budget', async () => {
  // Counted as the bytes arrive, across the four at once: a picture still
  // arriving when 10 MB is reached is cut off and left out, and none starts
  // after. Three 3 MB pictures fit; which ones depends on how the four interleave.
  const big = await heavy(3)
  for (let n = 0; n < 8; n++) routes[`/${n}.png`] = { body: big }
  const srcs = Array.from({ length: 8 }, (_, n) => ({ src: `${PICS}/${n}.png`, alt: '' }))
  const byBytes = await savePictures('weight', srcs)
  assert.ok(byBytes.filter(n => n !== null).length <= 3, `kept ${byBytes.filter(n => n !== null).length}`)
  assert.ok(requested.length < 8, `asked for ${requested.length}`)

  requested.length = 0
  for (let n = 0; n < 8; n++) routes[`/${n}.png`] = { body: await solid(10, 10), delayMs: 300 }
  const byTime = await savePictures('time', srcs, { budgetMs: 50 })
  assert.deepEqual(
    byTime.map(n => n !== null),
    [true, true, true, true, false, false, false, false],
  )
  assert.equal(requested.length, 4, 'none started once the budget had passed')
})

test('a picture that says it is too large is not read', async () => {
  let pulled = false
  web.net = async () =>
    new Response(
      new ReadableStream(
        {
          pull: c => {
            pulled = true
            c.enqueue(new Uint8Array(1024))
          },
        },
        { highWaterMark: 0 },
      ),
      { headers: { 'content-type': 'image/png', 'content-length': String(5 * 1024 * 1024 + 1) } },
    )
  assert.deepEqual(await savePictures('declared', [{ src: `${PICS}/a.png`, alt: '' }]), [null])
  assert.equal(pulled, false)
})

test('a src that is not a URL is left out, and the rest still come', async () => {
  routes = { '/a.png': { body: await solid(10, 10) } }
  const names = await savePictures('odd', [
    { src: 'not a url', alt: '' },
    { src: `${PICS}/a.png`, alt: '' },
  ])
  assert.deepEqual(
    names.map(n => n !== null),
    [false, true],
  )
})

test('saving the article again replaces its old pictures and removes their files', async () => {
  routes = { '/a.png': { body: await solid(20, 20, 0.5) }, '/b.png': { body: await solid(20, 20) } }
  const { id } = add()
  await fetchArticle(id, withLines([`${PICS}/a.png`, `${PICS}/b.png`]))
  const first = inline(id)
  assert.deepEqual(
    first.map(f => f.as),
    [`inline-${id}-0.png`, `inline-${id}-1.jpg`],
  )
  routes['/a.png'] = { body: await solid(20, 20) }
  // Rewritten, with one picture fewer.
  const item = await fetchArticle(id, article(`${PROSE} ${PROSE}\n\n![picture 0](kothai-picture:0)`, [`${PICS}/a.png`]))
  const now = inline(id)
  assert.deepEqual(
    now.map(f => f.as),
    [`inline-${id}-0.jpg`],
  )
  assert.deepEqual(linked(item.content?.text ?? ''), [now[0].id])
  assert.deepEqual(
    [first[0].name, first[1].name, now[0].name].map(n => existsSync(path.join(UPLOADS, n))),
    [false, false, true],
  )
  assert.deepEqual(onDisk(id), [now[0].name])
})

test('pictures are not downloaded for an article that will not be stored', async () => {
  routes = { '/a.png': { body: await solid(20, 20) } }
  const { id } = add({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })
  await fetchArticle(id, withLines([`${PICS}/a.png`]))
  assert.deepEqual(requested, [])
})

// setInline and removeUnused delete the stored pictures with the article they
// belonged to, so a re-fetch whose pictures all failed (a rate-limited CDN, the
// budget spent) left the same article with every picture gone (review of 6e3da16).
test('a copy that lost its pictures does not replace one that has them', async () => {
  const { id } = add()
  const loaf = (prose: string) => article(`${prose}\n\n![a loaf](kothai-picture:0)`, [`${PICS}/a.png`])
  routes = { '/a.png': { body: await solid(10, 10) } }
  const first = (await fetchArticle(id, loaf('a'.repeat(1_000)))).content?.text
  const [kept] = inline(id)
  assert.equal(first, `${'a'.repeat(1_000)}\n\n![a loaf](/api/v1/files/${kept.id})`)
  routes = { '/a.png': { status: 429, body: '' } }
  assert.equal((await fetchArticle(id, loaf('b'.repeat(1_050)))).content?.text, first, 'barely longer, no picture')
  assert.deepEqual(onDisk(id), [kept.name], 'its picture is kept')
  const fuller = (await fetchArticle(id, loaf('c'.repeat(1_200)))).content?.text
  assert.equal(fuller, 'c'.repeat(1_200), 'a fuller copy is taken even so')
  assert.deepEqual(onDisk(id), [])
})

// Only a failed download holds the old copy: a page that dropped a photograph
// would otherwise keep its old text until it grew by a tenth.
test('a copy with fewer pictures because the page has fewer replaces the old one', async () => {
  routes = { '/a.png': { body: await solid(10, 10) }, '/b.png': { body: await solid(20, 20) } }
  const { id } = add()
  await fetchArticle(id, withLines([`${PICS}/a.png`, `${PICS}/b.png`]))
  const item = await fetchArticle(id, withLines([`${PICS}/a.png`]))
  const now = inline(id)
  assert.equal(now.length, 1)
  assert.equal(item.content?.text, `${PROSE}\n\n![picture 0](/api/v1/files/${now[0].id})`)
  assert.deepEqual(onDisk(id), [now[0].name])
})

// A 1.4 note's own text is never replaced by a page (setContent), so pictures
// fetched for its link were only ever files nothing pointed at (review of 6e3da16).
test('pictures are not downloaded for a note whose text the person typed', async () => {
  routes = { '/a.png': { body: await solid(20, 20) } }
  const { id } = add()
  setContent(u, id, 'typed', 'My own words about the loaf.')
  await fetchArticle(id, withLines([`${PICS}/a.png`]))
  assert.deepEqual(requested, [])
  assert.deepEqual(get(id).content, { source: 'typed', text: 'My own words about the loaf.' })
})

// A flat 10,000 x 10,000 PNG is 406 KB on the wire, so some twenty-five fit
// the 10 MB budget, and each took 759 MB and 2.5 s to decode; four at once
// held 2.4 GB (review of 6e3da16). Its header gives it away before any decode.
test('a picture of too many pixels is left out, however small its file', async () => {
  const flat = sharp({ create: { width: 8000, height: 8000, channels: 3, background: '#c85028' } })
  routes = { '/vast.png': { body: await flat.png().toBuffer() }, '/ok.png': { body: await solid(10, 10) } }
  const names = await savePictures('vast', [
    { src: `${PICS}/vast.png`, alt: '' },
    { src: `${PICS}/ok.png`, alt: '' },
  ])
  assert.deepEqual(
    names.map(n => n !== null),
    [false, true],
  )
})

test('pictures download four at once but are decoded one at a time', async () => {
  for (let n = 0; n < 4; n++) routes[`/${n}.png`] = { body: await heavy(1) }
  let most = 0
  const watch = setInterval(() => {
    most = Math.max(most, sharp.counters().process)
  }, 1)
  try {
    const names = await savePictures(
      'one-by-one',
      [0, 1, 2, 3].map(n => ({ src: `${PICS}/${n}.png`, alt: '' })),
    )
    assert.equal(names.filter(n => n !== null).length, 4)
  } finally {
    clearInterval(watch)
  }
  assert.equal(most, 1, 'decodes under way at once')
})

test('an item deleted while its pictures download keeps none of them', async () => {
  const { id } = add()
  routes = { '/a.png': { body: await solid(20, 20), delayMs: 50 } }
  const net = web.net
  web.net = (url, init) => {
    deleteItem(u, id)
    return net(url, init)
  }
  web.page = async () => ({ ...NOTHING, article: withLines([`${PICS}/a.png`]) })
  queue(id, 'fetch')
  await work()
  assert.deepEqual(onDisk(id), [])
})

test('a saved article still reads after its site is gone', async () => {
  routes = { '/a.png': { body: await solid(20, 20) }, '/b.png': { body: await solid(30, 20) } }
  const { id } = add()
  await fetchArticle(id, withLines([`${PICS}/a.png`, `${PICS}/b.png`]))
  routes = {}
  const item = record((await call('GET', `/api/v1/items/${id}`)).body.item)
  assert.equal(item.textSource, 'article')
  const ids = linked(String(item.text))
  assert.equal(ids.length, 2)
  for (const fileId of ids) {
    const r = await call('GET', `/api/v1/files/${fileId}`)
    assert.deepEqual([r.status, r.headers.get('content-type')], [200, 'image/jpeg'])
  }
  assert.deepEqual(requested, ['/a.png', '/b.png'], 'nothing was asked of the site again')
})

// Learned in review: the new pictures were written under the names the stored
// article already pointed at, so a fetch that did not store its article left
// the old one showing the new page's pictures.
test('a re-fetch that is not stored leaves the old article showing its own pictures', async () => {
  routes = { '/a.png': { body: await solid(10, 10) } }
  const { id } = add()
  await fetchArticle(id, withLines([`${PICS}/a.png`]))
  const before = get(id).content?.text
  const [{ name }] = inline(id)
  const bytes = readFileSync(path.join(UPLOADS, name))
  const black = sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } })
  routes = { '/a.png': { body: await black.png().toBuffer() } }
  const net = web.net
  web.net = (url, init) => {
    db().prepare('UPDATE jobs SET lease_until = 1 WHERE item_id = ?').run(id) // the job is no longer this run's
    return net(url, init)
  }
  await fetchArticle(id, withLines([`${PICS}/a.png`]))
  assert.equal(get(id).content?.text, before, 'the old article is kept')
  assert.deepEqual(readFileSync(path.join(UPLOADS, name)), bytes, 'and so are its pictures')
  assert.deepEqual(onDisk(id), [name], 'the new ones are removed')
})

test('the card is filled in before the article’s pictures arrive', async () => {
  routes = { '/a.png': { body: await solid(10, 10) } }
  const { id } = add()
  let seen: { title: string; siteTitle: string | null } | null = null
  const net = web.net
  web.net = (url, init) => {
    const { title, siteTitle } = get(id)
    seen ??= { title, siteTitle }
    return net(url, init)
  }
  await fetchArticle(id, withLines([`${PICS}/a.png`]))
  assert.deepEqual(seen, { title: 'Bread', siteTitle: 'Bread' })
})
