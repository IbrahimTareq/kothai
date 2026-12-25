// The extract step: one call for what a save names and shows (ai/extract.ts),
// saved as one change: its finds, imageText, extracted_at, the frames the finds
// were read from, and their passages (complete writes the words).
//
// imageText, what the pictures show, is persisted because search and Ask both
// read it: it was once folded into the labelling prompt and thrown away, and
// the text burned into a short video's cover is often the best words there are
// to find it by (the describe step's reason, which this step replaced).
import { existsSync } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import path from 'node:path'
import * as ai from '../ai/index.ts'
import { UPLOAD_DIR } from '../config.ts'
import { fileNames, setPictures } from '../core/db/files.ts'
import { replaceFound, sameFind } from '../core/db/found.ts'
import type { FoundDetails } from '../core/db/found.ts'
import { getItem, patchItem } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import { dropFoundPassages } from '../core/db/passages.ts'
import { removeUnused } from '../core/uploads.ts'
import { isInstagramPost, isTikTokPost } from '../lib/ytdlp.ts'
import { readCapped } from '../lib/ssrf.ts'
import { get, saveThumb } from '../links/fetch.ts'
import { extractInput } from './extract-input.ts'
import { clearFrames, readFrames } from './frames.ts'
import { complete } from './next-step.ts'

// Named after the time it was taken at, as on disk: a re-extract that keeps the
// same frame keeps the same file.
const frameName = (itemId: string, at: number) => `frame-${itemId}-${Math.round(at * 1000)}.jpg`

// What IMDb says of a film or series a save names, from omdbapi.com: IMDb has no
// free service of its own. Only with a key the person asked for themselves
// (KOTHAI_OMDB_KEY): its terms allow no commercial use, so Kothai ships none.
const MAX_ANSWER = 100_000

async function askOmdb(key: string, query: Record<string, string>): Promise<Record<string, unknown>> {
  const url = `https://www.omdbapi.com/?${new URLSearchParams({ ...query, apikey: key })}`
  const body: unknown = JSON.parse(await readCapped(await get(url, 'application/json'), MAX_ANSWER))
  return typeof body === 'object' && body !== null ? { ...body } : {}
}
// "N/A" is its word for nothing.
const said = (v: unknown): string | undefined => (typeof v === 'string' && v && v !== 'N/A' ? v : undefined)

// Null unless exactly one has this very name (and year, where the post gives it).
// "Brand New Day" is several films, and the wrong one's rating is worse than none.
// `poster` is an address still to be fetched.
async function findFilm(name: string, year?: string): Promise<FoundDetails | null> {
  const key = process.env.KOTHAI_OMDB_KEY?.trim()
  if (!key) return null
  const { Search } = await askOmdb(key, { s: name, ...(year && { y: year }) })
  const rows: Record<string, unknown>[] = Array.isArray(Search) ? Search : []
  const same = rows.filter(
    r =>
      (r.Type === 'movie' || r.Type === 'series') &&
      sameFind({ kind: 'film', name }, { kind: 'film', name: String(r.Title) }),
  )
  const id = same.length === 1 ? said(same[0].imdbID) : undefined
  if (!id || !/^tt\d+$/.test(id)) return null
  const film = await askOmdb(key, { i: id, plot: 'short' })
  const details = {
    imdb: id,
    year: said(film.Year),
    director: said(film.Director),
    rating: said(film.imdbRating),
    plot: said(film.Plot),
    poster: said(film.Poster),
  }
  // Left in, one it does not know would blank what the post says of it.
  return Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined))
}

// Whatever goes wrong here costs a film its poster and rating, never the save its finds.
async function lookUp(itemId: string, name: string, year?: string) {
  const failed = (e: unknown) => {
    console.error('[film] could not look one up:', e instanceof Error ? e.message : e)
    return null
  }
  const film = await findFilm(name, year).catch(failed)
  if (!film) return null
  const { poster, ...details } = film
  const file = poster && (await saveThumb(poster, `film-${itemId}-${film.imdb}`).catch(failed))
  return { details, poster: file ? file.thumb : null }
}

export async function extractJob(job: Job): Promise<void> {
  const { userId } = job
  const item = getItem(userId, job.itemId)
  const vision = ai.roleEnabled('vision')
  if (!item || !(vision || ai.roleEnabled('llm'))) return void complete(job, () => {})
  const frames = readFrames(item.id)
  const input = extractInput(item, frames)
  // A picture's file can be gone by the time the call reads it: a frame the
  // start-up sweep took, a cover a restore did not bring back. Sent, it fails
  // the call with a plain ENOENT, and the text's finds are lost with it. With no
  // vision model none is sent: the call reads the text alone, and writes no
  // imageText.
  const pictures = vision ? input.pictures.filter(p => existsSync(p.absPath)) : []
  // An old post read by itself, whose video or slides were never fetched: what it
  // names may be only in those, and Look can still go and see.
  const more =
    (job.reason === 'opened' || job.reason === 'backlog') &&
    !frames.length &&
    !item.slides.length &&
    !!item.url &&
    (isTikTokPost(item.url) || (isInstagramPost(item.url) && !(item.type !== 'video' && item.slidesCheckedAt)))
  const answer = await ai.extract({ ...input, pictures })
  // The files this may replace, read before anything replaces them, and the new
  // ones as they come; removeUnused keeps whichever are still in use, as fetch
  // does. So a frame only a removed find came from goes, and every new one
  // when the item was deleted meanwhile.
  const names = fileNames(userId, item.id)
  let saved = false
  try {
    // The bytes before the rows, as fetch does with pictures: a row must never
    // point at a file that is not there yet.
    const cited = [...new Set(answer.items.flatMap(f => (f.frame === null ? [] : [f.frame])))]
    const copies: { n: number; name: string; at: number }[] = []
    for (const n of cited) {
      const { file, at } = frames[n - 1]
      const name = frameName(item.id, at)
      await copyFile(file, path.join(UPLOAD_DIR, name))
      names.push(name)
      copies.push({ n, name, at })
    }
    const films = await Promise.all(
      answer.items.map(f => (f.kind === 'film' ? lookUp(item.id, f.name, f.details.year) : null)),
    )
    const posters = films.flatMap(f => f?.poster ?? [])
    names.push(...posters)
    saved = complete(job, () => {
      dropFoundPassages(item.id)
      const ids = setPictures(userId, item.id, 'frame', [...copies.map(c => c.name), ...posters])
      const kept = new Map(copies.map((c, i) => [c.n, { file: ids[i], at: c.at }]))
      const finds = answer.items.map(({ frame, ...f }, i) => {
        const k = frame === null ? undefined : kept.get(frame)
        const film = films[i]
        const poster = film?.poster ? ids[copies.length + posters.indexOf(film.poster)] : undefined
        return {
          ...f,
          details: { ...f.details, ...film?.details, ...(poster && { poster }) },
          frameAt: k?.at ?? null,
          frameFile: k?.file ?? null,
        }
      })
      replaceFound(userId, item.id, finds)
      patchItem(userId, item.id, {
        imageText: pictures.length ? answer.imageText : undefined,
        [more ? 'glancedAt' : 'extractedAt']: new Date().toISOString(),
      })
    })
  } finally {
    await removeUnused(names)
    // Kept for a retry when the save did not happen; the start-up sweep takes
    // them once no extract is waiting.
    if (saved || !getItem(userId, item.id)) await clearFrames(item.id)
  }
}
