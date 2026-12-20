// What a link's page gives an item: title, text, picture, author. Needs no
// model.
import path from 'node:path'
import { setSlides, setThumb } from '../core/db/files.ts'
import { getItem, patchItem, setContent } from '../core/db/items.ts'
import { queue } from '../core/db/jobs.ts'
import type { Job } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { removeUnused } from '../core/uploads.ts'
import { saveThumb } from '../links/fetch.ts'
import { fetchInstagramSlides } from '../links/instagram.ts'
import { fetchLinkMeta, fetchYouTubeCaptions, isYouTubeVideo } from '../links/meta.ts'
import type { LinkMeta } from '../links/meta.ts'
import { complete } from './next-step.ts'
import { writeWords } from './words.ts'

// A rate limit on one picture usually clears in minutes.
const PICTURE_RETRY_MS = 60_000

const fileName = (webPath: string) => path.basename(webPath)

export async function fetchPage(job: Job): Promise<void> {
  const before = getItem(job.userId, job.itemId)
  if (!before?.url) return void complete(job, () => {})
  const meta = await fetchLinkMeta(before.url, before.id)
  const names = [before.thumb?.name, meta.thumb && fileName(meta.thumb)].filter(n => typeof n === 'string')
  // Captions are the actual content of a saved video, and YouTube publishes
  // them for the asking. `done` tells "this video has none", which is final,
  // from "not right now".
  const captions = isYouTubeVideo(before.url) ? await fetchYouTubeCaptions(before.url) : null
  try {
    if (captions && !captions.done) {
      transaction(() => {
        apply(job, meta, null)
        writeWords(job.userId, job.itemId)
      })
      throw Object.assign(new Error('YouTube would not give the captions for now'), { transient: true })
    }
    complete(job, () => {
      apply(job, meta, captions?.text ?? null)
      patchItem(job.userId, job.itemId, { fetchedAt: new Date().toISOString() })
    })
  } finally {
    // The picture just downloaded, if the item was deleted meanwhile, or the
    // one it replaced.
    await removeUnused(names)
  }
}

// Only what came back: a page with no description must not blank the one the
// item already has.
function apply({ userId, itemId, priority, reason }: Job, meta: LinkMeta, captions: string | null): void {
  const item = getItem(userId, itemId)
  if (!item) return
  const saidNothing = !item.siteTitle && !item.siteText && !item.content
  patchItem(userId, itemId, {
    siteTitle: meta.siteTitle || undefined,
    siteText: meta.siteDesc || undefined,
    siteName: meta.siteName || undefined,
    // An account from the export, or the person, outranks a display name.
    account: item.account || meta.author || undefined,
    // Until a model titles it, the page's own title beats the placeholder the
    // save made up. Not on an item that has been here for a while.
    title: (!item.labelledAt && reason !== 'boot' && meta.siteTitle) || undefined,
    imageSource: meta.thumb ? null : meta.thumbSrc || undefined,
  })
  if (meta.thumb) setThumb(userId, itemId, { name: fileName(meta.thumb), ratio: meta.thumbRatio ?? null })
  else if (meta.thumbSrc) queue(userId, itemId, 'image', { priority, reason, runAfter: Date.now() + PICTURE_RETRY_MS })
  // A transcript is the text of a video; its page yields only player chrome.
  if (captions) setContent(userId, itemId, 'captions', captions)
  else if (meta.article && !isYouTubeVideo(item.url ?? '')) setContent(userId, itemId, 'page', meta.article)
  // Labelled while its page was out of reach, from the bare address. Now that
  // there is something to read, it is owed a proper label.
  if (item.labelledAt && saidNothing && (meta.siteTitle || meta.siteDesc || meta.article))
    patchItem(userId, itemId, { labelledAt: null })
}

// A picture that could not be fetched the first time. Only the picture: asking
// the page twice is how you earn the next refusal.
export async function fetchImage(job: Job): Promise<void> {
  const item = getItem(job.userId, job.itemId)
  if (!item?.imageSource || item.thumb) return void complete(job, () => {})
  const saved = await saveThumb(item.imageSource, item.id)
  complete(job, () => {
    if (saved) setThumb(job.userId, item.id, { name: fileName(saved.thumb), ratio: saved.thumbRatio })
    patchItem(job.userId, item.id, { imageSource: null })
  })
  if (saved) await removeUnused([fileName(saved.thumb)])
}

// The rest of a multi-photo Instagram post, when someone opens it and never in
// bulk: a library of a few thousand posts would be hours of requests and
// thousands of pictures for decks nobody has looked at.
export async function fetchSlides(job: Job): Promise<void> {
  const item = getItem(job.userId, job.itemId)
  if (!item?.url) return void complete(job, () => {})
  const names = (await fetchInstagramSlides(item.url, item.id)).map(fileName)
  complete(job, () => {
    // One slide is a single picture, not a deck: only that it was checked.
    if (names.length > 1) setSlides(job.userId, item.id, names)
    patchItem(job.userId, item.id, { slidesCheckedAt: new Date().toISOString() })
  })
  await removeUnused(names)
}
