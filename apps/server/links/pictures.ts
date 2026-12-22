// An article's pictures, downloaded into data/uploads so it still reads once
// its site is gone. Every src comes from the page, which the person did not
// write: each goes through get(), and so through the SSRF guard on every hop,
// even though read-article.ts has already checked it is http(s).
import { randomUUID } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { UPLOAD_DIR } from '../config.ts'
import { readCappedBytes } from '../lib/ssrf.ts'
import type { Picture } from './article.ts'
import { get, shrinkPicture } from './fetch.ts'

const AT_ONCE = 4
const MAX_PICTURE = 5 * 1024 * 1024 // as a thumbnail's
// Per article. A page of thirty full-size photographs must not cost the job
// minutes or the disk hundreds of megabytes; what is past these is left out.
const MAX_BYTES = 10 * 1024 * 1024
const BUDGET_MS = 45_000

// One entry per picture: its file's name in data/uploads, or null when it was
// left out. A picture that fails is never asked for again on its own; the
// next fetch of the page tries them all.
//
// Each call names its files afresh. Named only by position, a re-fetch wrote
// over the files the stored article pointed at, and when its own article was
// not stored after all, the old one showed the new page's pictures (review of
// d23e5f0). Whichever set ends up unused, removeUnused takes.
export async function savePictures(
  itemId: string,
  pictures: Picture[],
  { budgetMs = BUDGET_MS }: { budgetMs?: number } = {},
): Promise<(string | null)[]> {
  const names: (string | null)[] = pictures.map(() => null)
  const token = randomUUID().slice(0, 8)
  const until = Date.now() + budgetMs
  const bytes = { left: MAX_BYTES }
  let next = 0
  // A download under way when the time is up finishes, within get()'s own
  // timeout; one under way when the bytes run out is cut off and left out.
  const worker = async () => {
    while (next < pictures.length && bytes.left > 0 && Date.now() < until) {
      const n = next++
      let name: string | null = null
      try {
        const res = await get(pictures[n].src, 'image/*')
        const type = res.headers.get('content-type') || ''
        if (!type.startsWith('image/') || Number(res.headers.get('content-length')) > MAX_PICTURE) {
          await res.body?.cancel()
          continue
        }
        // One byte past the cap is enough to know it is too big; the header
        // above can be missing, or lie.
        const buf = await readCappedBytes(res, MAX_PICTURE + 1, bytes)
        if (!buf.length || buf.length > MAX_PICTURE || bytes.left <= 0) continue
        const { data, ext } = await shrinkPicture(buf)
        name = `inline-${itemId}-${token}-${n}.${ext}`
        await writeFile(path.join(UPLOAD_DIR, name), data)
        names[n] = name
      } catch (e) {
        console.warn(`[pictures] left out picture ${n}:`, e instanceof Error ? e.message : e)
        // Half written, and nothing refers to it.
        if (name) await unlink(path.join(UPLOAD_DIR, name)).catch(() => {})
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  return names
}
