// What happens to a link's og:image: shrunk before it is stored, and remembered
// when the download failed for a reason that passes.
//
// Mocks are installed before the subjects are imported; see oembed.test.ts.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'

// apps/server/config.ts freezes the upload dir at import time, and saving a
// thumbnail writes it there.
process.env.KOTHAI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-thumbnails-'))
const { UPLOAD_DIR } = await import('../../../apps/server/config.ts')
mkdirSync(UPLOAD_DIR, { recursive: true })

const PAGE = 'https://example.com/post'
const IMAGE = 'https://cdn.example.com/og.png'

const solid = (width: number, height: number, alpha = 1) =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 80, b: 40, alpha } } })

// What the image URL answers. Swapped per test.
let image: { status?: number; error?: Error; body?: Buffer | ReadableStream<Uint8Array> } = {}
const serve = async (body: Buffer | Promise<Buffer>) => {
  image = { body: await body }
}

const realSsrf = await import('../../../apps/server/lib/ssrf.ts')
mock.module('../../../apps/server/lib/ssrf.ts', {
  namedExports: {
    ...realSsrf,
    safeFetch: async (url: string) => {
      if (url === PAGE)
        return new Response(`<html><head><meta property="og:image" content="${IMAGE}"></head></html>`, {
          headers: { 'content-type': 'text/html' },
        })
      if (url !== IMAGE) return new Response(null, { status: 404 })
      if (image.error) throw image.error
      if (image.status) return new Response(null, { status: image.status })
      return new Response(image.body, { headers: { 'content-type': 'image/png' } })
    },
  },
})

const { fetchLinkMeta } = await import('../../../apps/server/links/meta.ts')

const stored = (thumb: string | null | undefined) =>
  sharp(readFileSync(path.join(UPLOAD_DIR, path.basename(thumb || ''))))

// ---- shrinking --------------------------------------------------------------
// og:images arrive at whatever size the site publishes: the demo's twenty-one
// came to 3.7 MB, with Wikipedia's at 1280px and NN/g's at 8001x4188, all for
// cards about 250px wide.

test('saving: a huge opaque image is stored as a JPEG no longer than 960px on its long edge', async () => {
  await serve(solid(8001, 4188).png().toBuffer())
  const { thumb, thumbRatio } = await fetchLinkMeta(PAGE, 'big')
  assert.equal(thumb, 'meta-big.jpg')
  assert.equal(thumbRatio, 1.912, 'the stored shape, so a card holds it before the image loads')
  const meta = await stored(thumb).metadata()
  assert.equal(meta.format, 'jpeg')
  assert.equal(meta.width, 960)
  assert.equal(meta.height, 502)
})

test('saving: a small image is not enlarged', async () => {
  await serve(solid(200, 100).png().toBuffer())
  const meta = await stored((await fetchLinkMeta(PAGE, 'small')).thumb).metadata()
  assert.equal(meta.width, 200)
  assert.equal(meta.height, 100)
})

// A transparent logo flattened into a JPEG gets a box around it, so
// transparency keeps PNG. Not WebP for either: local vision (llama.cpp's
// stb_image) cannot decode it, and it reads these same files.
test('saving: a transparent image stays a PNG with its alpha', async () => {
  await serve(solid(1200, 1200, 0.5).png().toBuffer())
  const { thumb } = await fetchLinkMeta(PAGE, 'logo')
  assert.equal(thumb, 'meta-logo.png')
  const meta = await stored(thumb).metadata()
  assert.equal(meta.hasAlpha, true)
  assert.equal(meta.width, 960)
})

test('saving: bytes that are not an image leave no thumbnail, and are not retried', async () => {
  await serve(Promise.resolve(Buffer.from('<html>not an image</html>')))
  const meta = await fetchLinkMeta(PAGE, 'junk')
  assert.equal(meta.thumb, null)
  assert.ok(!meta.thumbSrc)
})

test('saving: a picture past its cap is not read to its end', async () => {
  const MB = 1024 * 1024
  let pulled = 0
  const chunk = new Uint8Array(64 * 1024)
  image = {
    body: new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulled >= 100 * MB) return c.close()
        pulled += chunk.length
        c.enqueue(chunk)
      },
    }),
  }
  const meta = await fetchLinkMeta(PAGE, 'huge')
  assert.equal(meta.thumb, null)
  assert.ok(pulled < 20 * MB, `read ${Math.round(pulled / MB)} MB`)
})

// ---- retrying -----------------------------------------------------------------
// A download that failed for a reason that passes used to lose the image for
// good: the note was marked fetched, and nothing looks at a fetched note's
// metadata again. A fresh demo hit exactly this, opengraph.githubassets.com
// answering 429 while the seed fetched every link at once.

test('fetchLinkMeta: an image that answers 429, 5xx or drops the connection is remembered', async () => {
  image = { status: 429 }
  assert.equal((await fetchLinkMeta(PAGE, 'n1')).thumbSrc, IMAGE)
  image = { status: 503 }
  assert.equal((await fetchLinkMeta(PAGE, 'n1')).thumbSrc, IMAGE)
  image = { error: new TypeError('fetch failed') }
  const meta = await fetchLinkMeta(PAGE, 'n1')
  assert.equal(meta.thumb, null)
  assert.equal(meta.thumbSrc, IMAGE)
})

test('fetchLinkMeta: an image that is gone (404) is not remembered', async () => {
  image = { status: 404 }
  const meta = await fetchLinkMeta(PAGE, 'n1')
  assert.equal(meta.thumb, null)
  assert.ok(!meta.thumbSrc)
})

const library = await import('../../helpers/library.ts')
library.fresh()

// Thumbnails saved before the 960px shrink are still stored as published: the
// first Everything view of a real install fetched 6.7 MB of them, one a
// 3024x4032 JPEG drawn at 211px (technical audit, 2026-10-11). A boot sweep
// shrinks those in place, under the same name, so no note has to change.
test('stored thumbnails: an oversized one is shrunk in place, a small one is left alone', async () => {
  const { tidyStoredThumbs } = await import('../../../apps/server/links/fetch.ts')
  const big = path.join(UPLOAD_DIR, 'meta-old.jpg')
  const small = path.join(UPLOAD_DIR, 'meta-small.jpg')
  await solid(3024, 4032).jpeg().toFile(big)
  await solid(400, 300).jpeg().toFile(small)
  const smallBefore = readFileSync(small)

  await tidyStoredThumbs()

  const shrunk = await sharp(big).metadata()
  assert.equal(shrunk.format, 'jpeg')
  assert.equal(Math.max(shrunk.width!, shrunk.height!), 960)
  assert.equal(shrunk.width! / shrunk.height!, 3024 / 4032)
  assert.deepEqual(readFileSync(small), smallBefore)
})

// Looking at every picture at every start kept about 130 MB for good on a
// library of 1,900 items (Docker, 2026-12-22).
test('stored thumbnails are gone through once, and again when a restore swaps the folder', async () => {
  const { tidyStoredThumbs } = await import('../../../apps/server/links/fetch.ts')
  const thumb = path.join(UPLOAD_DIR, 'meta-later.jpg')
  const width = async () => (await sharp(readFileSync(thumb)).metadata()).width
  await tidyStoredThumbs()
  await solid(2000, 1000).jpeg().toFile(thumb)
  await tidyStoredThumbs()
  assert.equal(await width(), 2000)
  // The folder that came with a backup from 1.4 has no mark in it.
  rmSync(path.join(UPLOAD_DIR, '.thumbs-shrunk'))
  await tidyStoredThumbs()
  assert.equal(await width(), 960)
})

// 1,762 of 1,791 in a real library: each card grew when its picture came, and
// the wall moved under the finger.
test('a stored thumbnail with no shape is measured, on its side if its camera was', async () => {
  const { tidyStoredThumbs } = await import('../../../apps/server/links/fetch.ts')
  const { getItem } = await import('../../../apps/server/core/db/items.ts')
  library.fresh()
  await solid(540, 960).jpeg().toFile(path.join(UPLOAD_DIR, 'meta-tall.jpg'))
  await solid(400, 200).jpeg().withMetadata({ orientation: 6 }).toFile(path.join(UPLOAD_DIR, 'meta-turned.jpg'))
  const [tall, turned, gone] = ['meta-tall.jpg', 'meta-turned.jpg', 'meta-gone.jpg'].map(
    thumb => library.save({ thumb }).id,
  )
  const before = getItem(library.u, tall)?.updatedAt
  await tidyStoredThumbs()
  const shape = (id: string) => getItem(library.u, id)?.thumb?.ratio
  assert.deepEqual([shape(tall), shape(turned), shape(gone)], [0.563, 0.5, null])
  assert.equal(getItem(library.u, tall)?.updatedAt, before, 'the save itself did not change')
})
