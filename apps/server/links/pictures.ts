// An article's pictures, downloaded into data/uploads so it still reads once
// its site is gone. Every src comes from the page, which the person did not
// write: each goes through get(), and so through the SSRF guard on every hop,
// even though read-article.ts has already checked it is http(s).
import { writeFile } from 'node:fs/promises'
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
export async function savePictures(
  itemId: string,
  pictures: Picture[],
  { budgetMs = BUDGET_MS }: { budgetMs?: number } = {},
): Promise<(string | null)[]> {
  const names: (string | null)[] = pictures.map(() => null)
  const until = Date.now() + budgetMs
  let arrived = 0
  let next = 0
  // A download already under way when a limit is reached finishes: get()'s
  // own timeout bounds it.
  const worker = async () => {
    while (next < pictures.length && arrived < MAX_BYTES && Date.now() < until) {
      const n = next++
      try {
        const res = await get(pictures[n].src, 'image/*')
        if (!(res.headers.get('content-type') || '').startsWith('image/')) {
          await res.body?.cancel()
          continue
        }
        // One byte past the cap is enough to know it is too big.
        const buf = await readCappedBytes(res, MAX_PICTURE + 1)
        arrived += buf.length
        if (!buf.length || buf.length > MAX_PICTURE) continue
        const { data, ext } = await shrinkPicture(buf)
        const name = `inline-${itemId}-${n}.${ext}`
        await writeFile(path.join(UPLOAD_DIR, name), data)
        names[n] = name
      } catch (e) {
        console.warn(`[pictures] left out ${new URL(pictures[n].src).host}:`, e instanceof Error ? e.message : e)
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  return names
}
