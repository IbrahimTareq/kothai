// What a link's page gives an item: title, text, picture, author. Needs no
// model.
import { fileNames, setPictures, setSlides, setThumb } from '../core/db/files.ts'
import { getItem, patchItem, setContent } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { queue, renew } from '../core/db/jobs.ts'
import type { Job } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { removeUnused } from '../core/uploads.ts'
import { isInstagramPost, YtDlpFailed } from '../lib/ytdlp.ts'
import { isMarkdown, plainText } from '@kothai/api/markdown'
import { type Article, withPictures } from '../links/article.ts'
import { saveThumb } from '../links/fetch.ts'
import { fetchLinkMeta } from '../links/meta.ts'
import type { LinkMeta } from '../links/meta.ts'
import { savePictures } from '../links/pictures.ts'
import { youtubeVideoId } from '@kothai/api/youtube'
import { fetchYouTubeCaptions } from '../links/youtube.ts'
import { complete, extractFollows, rolesOn } from './next-step.ts'
import { writeWords } from './words.ts'

// A rate limit on one picture usually clears in minutes.
const PICTURE_RETRY_MS = 60_000

export async function fetchPage(job: Job): Promise<void> {
  const before = getItem(job.userId, job.itemId)
  if (!before?.url) return void complete(job, () => {})
  // Frames are for a vision model: with only a language model on, extract reads
  // the caption and pictures, and a download would be wasted.
  const on = rolesOn()
  const meta = await fetchLinkMeta(before.url, before.id, {
    reread: Boolean(before.fetchedAt),
    hasArticle: hasArticle(before),
    video: extractFollows(job.reason, on) && on.vision,
  }).catch(e => {
    // A deleted or private post has no slides to wait for. Left unchecked,
    // every open of one ran yt-dlp again behind the 15 s Instagram gap, and old
    // libraries are full of them. Only 'gone': a block or a timeout passes.
    if (e instanceof YtDlpFailed && e.reason === 'gone' && isInstagramPost(before.url ?? ''))
      patchItem(job.userId, before.id, { slidesCheckedAt: new Date().toISOString() })
    throw e
  })
  // Captions are the actual content of a saved video, and YouTube publishes
  // them for the asking. `done` tells "this video has none", which is final,
  // from "not right now".
  const captions = youtubeVideoId(before.url) ? await fetchYouTubeCaptions(before.url) : null
  const text = captions?.text ?? null
  // The files this may replace, read before anything replaces them, and the
  // new ones as they come; removeUnused keeps whichever are still in use. So a
  // new picture is removed too when its item was deleted meanwhile.
  // A post's new slides are among them: the ones apply records are kept, and
  // the rest (a single picture's, a stale run's) would stay in uploads for good.
  const names: (string | null | undefined)[] = [meta.thumb, ...(meta.slides ?? [])]
  try {
    names.push(...fileNames(job.userId, before.id))
    // The card first: its title and picture must not wait the up to a minute
    // an article's pictures can take.
    // Only while the job is still this run's: a stale run, its lease run out,
    // overwrote a newer run's fields and orphaned that run's thumb (piece 3
    // handover). renew answers that; extending the lease as it does is harmless,
    // since the run goes on working on the job. Outside the transaction: renew
    // also moves job.leaseUntil, which a rollback does not undo, and fail() then
    // took the job for someone else's and recorded nothing.
    if (!renew(job, Date.now())) return
    transaction(() => {
      apply(job, meta, text)
      writeWords(job.userId, job.itemId)
    })
    if (meta.audioLater)
      throw Object.assign(new Error('The episode’s audio could not be looked up'), { transient: true })
    if (captions && !captions.done)
      throw Object.assign(new Error('YouTube would not give the captions for now'), { transient: true })
    // Only once the text is known, and only for an article that will be
    // stored: a teaser's thirty photographs are not worth the download.
    const now = getItem(job.userId, job.itemId)
    const article = now && toStore(now, meta, text)
    const pictures = article ? await savePictures(before.id, article.pictures) : []
    names.push(...pictures)
    complete(job, () => {
      storeArticle(job, meta, text, pictures)
      patchItem(job.userId, job.itemId, { fetchedAt: new Date().toISOString() })
    })
  } finally {
    await removeUnused(names.filter(n => typeof n === 'string'))
  }
}

// 'page' is what 1.4 called it.
const hasArticle = ({ content }: Item) => content?.source === 'article' || content?.source === 'page'

// Only what came back: a page with no description must not blank the one the
// item already has.
function apply({ userId, itemId, priority, reason }: Job, meta: LinkMeta, captions: string | null): void {
  const item = getItem(userId, itemId)
  if (!item) return
  // A transcript is the text of a video; its page yields only player chrome.
  if (captions) setContent(userId, itemId, 'transcript', captions)
  // Nothing on a wall is the saved page's, and asking again meets the same wall.
  // A moved page lands here too (oEmbed never answers for one), already logged.
  if (meta.wall)
    return void (meta.moved || console.warn(`[fetch] ${new URL(item.url ?? '').host} answered with a wall`))
  // A page that held an article and now holds none is a soft 404 or a parked
  // page, not a new description. Who made it still counts.
  const page: LinkMeta =
    hasArticle(item) && !meta.article
      ? { siteTitle: null, siteText: null, siteName: null, thumb: null, author: meta.author }
      : meta
  const saidNothing = !item.siteTitle && !item.siteText && !item.content
  patchItem(userId, itemId, {
    siteTitle: page.siteTitle || undefined,
    siteText: page.siteText || undefined,
    siteName: page.siteName || undefined,
    // An account from the export, or the person, outranks a display name.
    account: item.account || page.author || undefined,
    // Until a model titles it, the page's own title beats the placeholder the
    // save made up. Not on an item that has been here for a while.
    title: (!item.labelledAt && reason !== 'boot' && reason !== 'opened' && page.siteTitle) || undefined,
    imageSource: page.thumb ? null : page.thumbSrc || undefined,
    audioUrl: meta.audio?.url,
    audioSeconds: meta.audio?.seconds ?? undefined,
    audioNote: meta.audioNote,
  })
  // Present only for an Instagram post. One slide is a single picture, not a
  // deck. A read with a failed download must not take slides from a stored deck,
  // nor mark the post checked: the next open tries again.
  let newSlides = false
  if (meta.slides) {
    const kept = meta.slides.filter(n => n !== null)
    const failed = kept.length < meta.slides.length
    if (kept.length > 1 && !(failed && kept.length < item.slides.length)) {
      newSlides = kept.join() !== item.slides.map(s => s.name).join()
      setSlides(userId, itemId, kept)
    }
    if (!failed) patchItem(userId, itemId, { slidesCheckedAt: new Date().toISOString() })
  }
  if (page.thumb) setThumb(userId, itemId, { name: page.thumb, ratio: page.thumbRatio ?? null })
  else if (page.thumbSrc) queue(userId, itemId, 'image', { priority, reason, runAfter: Date.now() + PICTURE_RETRY_MS })
  // Labelled while its page was out of reach, from the bare address. Now that
  // there is something to read, it is owed a proper label.
  if (item.labelledAt && saidNothing && (meta.siteTitle || meta.siteText || meta.article))
    patchItem(userId, itemId, { labelledAt: null })
  // Extracted from the caption, slides and frames it had. New ones are owed an
  // extract of their own; the same caption read again is not. Frames are new
  // every time, even of a video that has not changed: they are pulled only on a
  // save's fetch, and a save is new reading (spec §3).
  if ((page.siteText && page.siteText !== item.siteText) || newSlides || meta.frames)
    patchItem(userId, itemId, { extractedAt: null, likely: null })
}

// The article and its pictures, asked again of the item as it is now: it may
// have changed while they downloaded.
function storeArticle({ userId, itemId }: Job, meta: LinkMeta, captions: string | null, pictures: (string | null)[]) {
  const item = getItem(userId, itemId)
  const article = item && toStore(item, meta, captions)
  if (!article) return
  const kept = pictures.filter(n => n !== null)
  // setPictures and removeUnused take the stored pictures with the article they
  // belonged to, so a re-fetch whose pictures all failed (a rate-limited CDN,
  // the budget spent) left the same article with none (review of 6e3da16).
  // Pictures lost to a failed download are worth it only for meaningfully more
  // text. Fewer because the page now has fewer is the page's own change, and
  // replaces the old copy.
  const had = fileNames(userId, itemId).filter(n => n.startsWith('inline-')).length
  if (pictures.includes(null) && kept.length < had && article.text.length < textLength(item) * 1.1) return
  const ids = setPictures(userId, itemId, 'inline', kept)
  const fileIds = pictures.map(n => n && ids[kept.indexOf(n)])
  setContent(userId, itemId, 'article', withPictures(article.markdown, fileIds))
}

// The page's article, when this fetch stores it. Not over a transcript,
// from a wall or from a page that moved; and a teaser, or a page cut short, must
// not replace the whole article an earlier fetch kept: a copy under half as long
// is not taken. Never over a 1.4 note's own text either: setContent keeps that, and the pictures
// downloaded for it were left as files nothing pointed at (review of 6e3da16).
function toStore(item: Item, { article, wall, moved }: LinkMeta, captions: string | null): Article | null {
  if (
    captions ||
    wall ||
    moved ||
    !article ||
    youtubeVideoId(item.url ?? '') ||
    item.content?.source === 'typed' ||
    item.content?.source === 'transcript'
  )
    return null
  return article.text.length >= textLength(item) / 2 ? article : null
}

// Both copies are measured by their words, a picture's alt text among them,
// not by Markdown: this is the stored one's.
export function textLength({ content }: Item): number {
  if (!content) return 0
  return (isMarkdown(content.source) ? plainText(content.text) : content.text).length
}

// A picture that could not be fetched the first time. Only the picture: asking
// the page twice is how you earn the next refusal.
export async function fetchImage(job: Job): Promise<void> {
  const item = getItem(job.userId, job.itemId)
  if (!item?.imageSource || item.thumb) return void complete(job, () => {})
  const saved = await saveThumb(item.imageSource, item.id)
  complete(job, () => {
    if (saved) setThumb(job.userId, item.id, { name: saved.thumb, ratio: saved.thumbRatio })
    patchItem(job.userId, item.id, { imageSource: null })
  })
  if (saved) await removeUnused([saved.thumb])
}
