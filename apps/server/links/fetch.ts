// The outbound half of link metadata: the one fetch every scrape goes through,
// and the thumbnail download that writes what it finds into data/uploads.
// Shared by the generic link path (meta.ts) and the Instagram one, which is
// why it is not in either.
import { existsSync } from 'node:fs'
import { readdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { UPLOAD_DIR } from '../config.ts'
import { readCappedBytes, safeFetch } from '../lib/ssrf.ts'
import { MAX_PIXELS } from '../lib/upload.ts'

const FETCH_TIMEOUT_MS = 8000
export const MAX_HTML = 1024 * 1024 // only scan the first 1 MB for meta tags
const MAX_THUMB = 5 * 1024 * 1024
// Long edge, in pixels, of every stored thumbnail. The largest place one is
// drawn is the 620px article hero in the expanded view, and cards are ~250px,
// so 960 covers both on a 2x screen with one file.
const THUMB_EDGE = 960
// An article's pictures, larger: one can fill the reading column, not a card.
const PICTURE_EDGE = 1440
const UA = 'Mozilla/5.0 (compatible; Kothai/1.0; local notes app)'

// A cheap synchronous http(s)-only check, used to filter scraped URL lists
// (parseInstagramCarousel) before any of them is worth a fetch. It says nothing
// about where a URL points — http://169.254.169.254 passes it — so it is a
// pre-filter, never the guard. safeFetch(), inside get() below, is the guard.
export function isSafeFetchUrl(url: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

// The one outbound fetch in the whole server: every og:image scrape, oEmbed
// lookup, Instagram embed page and thumbnail download goes through here, and
// all of those URLs come from content the user did not write. safeFetch applies
// the SSRF guard (see apps/server/lib/ssrf.ts) to this URL and to every redirect hop.
//
// One AbortSignal covers the entire redirect chain rather than each hop, so a
// server that redirects slowly forever still cannot hold a request open past
// FETCH_TIMEOUT_MS.
//
// Exported so tests can assert the guard is actually wired in here, not just
// that the predicates themselves are correct.
export async function get(url: string, accept: string): Promise<Response> {
  const res = await safeFetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'User-Agent': UA, Accept: accept },
  })
  if (!res.ok) {
    // The status rides on the error, not only in the message: isTransient below
    // reads it, and parsing it back out of a string would break the moment this
    // message is reworded.
    const err: Error & { status?: number } = new Error(`HTTP ${res.status}`)
    err.status = res.status
    throw err
  }
  return res
}

// Whether a failed get() is worth asking again later. A rate limit, a server
// error and a dropped or timed-out connection pass; a 404, an address the SSRF
// guard refuses, and bytes that do not decode as an image do not, and retrying
// them would only hammer a host for an answer that cannot change.
export function isTransient(e: unknown): boolean {
  const status = typeof e === 'object' && e !== null && 'status' in e ? e.status : undefined
  if (typeof status === 'number') return status === 408 || status === 429 || status >= 500
  // No answer from the name server, which is what having no network looks like.
  if (typeof e === 'object' && e !== null && 'code' in e && e.code === 'EAI_AGAIN') return true
  return e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError' || e.message === 'fetch failed')
}

// A number that names no character stays as written: String.fromCodePoint
// threw a RangeError on a typo'd &#99999999;, and every HTML page's <title>
// comes through here, so one typo failed the whole fetch (review of 6e3da16).
// A lone surrogate is no character either.
const codePoint = (entity: string, n: number) =>
  n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? entity : String.fromCodePoint(n)

export function decodeEntities(s: string): string {
  return (s || '')
    .replace(/&#(\d+);/g, (e, n) => codePoint(e, +n))
    .replace(/&#x([0-9a-f]+);/gi, (e, n) => codePoint(e, parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

// `key` names the file, not just the note: a note's own thumbnail keys off the
// bare note id, its carousel slides off `<itemId>-<i>`. Every file still starts
// `meta-` so the uploads wipe and the per-note delete sweep keep matching them.
// Named as the note fields they land in, so a caller can assign them straight
// on. `thumbRatio` is width over height: with it a card holds its shape before
// the image arrives, where it used to grow when the image loaded and repack
// the board around it.
interface SavedThumb {
  thumb: string // the file's name in data/uploads
  thumbRatio: number
}

export async function saveThumb(url: string, key: string): Promise<SavedThumb | null> {
  const res = await get(url, 'image/*')
  const ct = res.headers.get('content-type') || ''
  if (!ct.startsWith('image/')) return null
  // One byte past the cap is enough to know it is too big.
  const buf = await readCappedBytes(res, MAX_THUMB + 1)
  if (!buf.length || buf.length > MAX_THUMB) return null
  const { data, ext, width, height } = await shrinkThumb(buf)
  const name = `meta-${key}.${ext}`
  await writeFile(path.join(UPLOAD_DIR, name), data)
  return { thumb: name, thumbRatio: Math.round((width / height) * 1000) / 1000 }
}

// Thumbnails saved before shrinkThumb existed are still stored as published:
// the first Everything view of a real install fetched 6.7 MB of them, one a
// 3024x4032 JPEG drawn at 211px (technical audit, 2026-10-11). Run at boot, it
// shrinks those in place under the same name, so no note's thumb has to change
// — which is also why one whose shrink would change its format is left as it
// is. After the first boot it reads only headers, finds nothing, and is done.
export async function shrinkStoredThumbs() {
  // Once per folder of pictures: opening every one at every start kept about
  // 130 MB for good on a 1,900-item library. The mark sits among them because a
  // restore swaps the whole folder, and one from 1.4 has pictures to shrink.
  const done = path.join(UPLOAD_DIR, '.thumbs-shrunk')
  if (existsSync(done)) return
  for (const name of await readdir(UPLOAD_DIR)) {
    if (!name.startsWith('meta-')) continue
    const file = path.join(UPLOAD_DIR, name)
    try {
      const { width = 0, height = 0 } = await sharp(file).metadata()
      if (Math.max(width, height) <= THUMB_EDGE) continue
      const { data, ext } = await shrinkThumb(await readFile(file))
      if (path.extname(name).replace('.jpeg', '.jpg') !== `.${ext}`) continue
      // Through a temporary file: a reader mid-write would get half a picture.
      await writeFile(`${file}.tmp`, data)
      await rename(`${file}.tmp`, file)
    } catch (e) {
      console.error('[thumb] could not shrink', name, '-', e instanceof Error ? e.message : e)
    }
  }
  await writeFile(done, '')
}

// Stored as published, the demo's twenty-one thumbnails came to 3.7 MB for
// cards ~250px wide: Wikipedia sends 1280px JPEGs of up to 510 KB, and NN/g an
// 8001x4188 PNG that costs the browser ~134 MB to decode. Shrunk once here,
// every later view, and every vision call that reads the file, pays for 960px.
//
// JPEG, or PNG when the image really is see-through (a logo flattened into a
// JPEG gets a box behind it). Never WebP, though it is smaller: local vision
// decodes these files with llama.cpp's stb_image, which cannot read it.
// rotate() applies the EXIF orientation before the metadata carrying it is
// dropped, or a phone photo lands on its side. A saved image's thumb is made
// here too (capture.ts), and an article's pictures, larger (pictures.ts).
export const shrinkThumb = (buf: Buffer) => shrink(buf, THUMB_EDGE, MAX_PIXELS)

// An article's pictures, one at a time in the whole process, and none past
// MAX_ARTICLE_PIXELS. A flat 10,000 x 10,000 PNG is 406 KB on the wire, so
// some twenty-five fit one article's 10 MB; each took 759 MB and 2.5 s to
// decode, and pictures.ts's four downloads at once held 2.4 GB and every
// thread sharp had (review of 6e3da16). The downloads stay four wide.
const MAX_ARTICLE_PIXELS = 40_000_000
let shrinking: Promise<unknown> = Promise.resolve()
export function shrinkPicture(buf: Buffer) {
  const done = shrinking.then(() => shrink(buf, PICTURE_EDGE, MAX_ARTICLE_PIXELS))
  shrinking = done.catch(() => {}) // the caller has the failure; the next picture still goes
  return done
}

async function shrink(buf: Buffer, edge: number, maxPixels: number) {
  // The header only: a picture too large to decode is refused before it is.
  const { hasAlpha, width = 0, height = 0 } = await sharp(buf).metadata()
  if (width * height > maxPixels) throw new Error(`${width}x${height} is past the ${maxPixels} pixel limit`)
  // A link's picture is decoded here without passing lib/upload.ts.
  const { data: pixels, info: size } = await sharp(buf, { limitInputPixels: maxPixels })
    .rotate()
    .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    .raw()
    .toBuffer({ resolveWithObject: true })
  // Read from the shrunk pixels: stats() on the input decoded it whole a
  // second time, at full size.
  const img = sharp(pixels, { raw: { width: size.width, height: size.height, channels: size.channels } })
  const png = hasAlpha && !(await img.clone().stats()).isOpaque
  const { data, info } = await (png ? img.png() : img.jpeg({ quality: 80, mozjpeg: true })).toBuffer({
    resolveWithObject: true,
  })
  return { data, ext: png ? 'png' : 'jpg', width: info.width, height: info.height }
}
