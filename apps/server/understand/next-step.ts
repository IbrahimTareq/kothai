// What an item needs next: one answer, from what it already carries and which
// AI roles are on. A save runs fetch (or read, for a PDF), transcribe
// (audio), extract, label, points (a long read's), index, each queued when the one before it ends.
import * as ai from '../ai/index.ts'
import type { Role } from '../ai/roles.ts'
import type { Trigger } from '../ai/usage.ts'
import { getItem, patchItem, setTags } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { jobKinds } from '../core/db/job-progress.ts'
import { finish, PRIORITY, queue } from '../core/db/jobs.ts'
import type { Job, Kind } from '../core/db/jobs.ts'
import { withAccountTag } from '../data/tags.ts'
import { isMarkdown, plainText } from '@kothai/api/markdown'
import { isInstagramPost } from '../lib/ytdlp.ts'
import { ASK_PAST, soundOf } from './audio.ts'
import { extractInput } from './extract-input.ts'
import { readFrames } from './frames.ts'
import { writeWords } from './words.ts'

// All a model is given to label an item from. A note's own text is the note:
// left out, the model was handed an empty string for every note and made a
// title, summary and tags up from nothing.
export const readable = (i: Item): string =>
  [i.url, i.type === 'note' ? i.note : null, i.siteTitle, i.siteText, i.content?.text, i.imageText]
    .filter(Boolean)
    .join('\n\n')

// With nothing to read, nothing is labelled: a PDF before its text is read and
// an image no vision model has looked at were labelled from an empty string.
//
// An Instagram address says nothing: given `instagram.com/reel/…` alone, the
// model invented `platform, view, web` for 80 posts of a real import, and
// those tags then fed every later item's suggestions. It waits for a caption,
// or for its picture to be described.
const hasEvidence = (item: Item): boolean =>
  item.url && isInstagramPost(item.url)
    ? Boolean(item.siteTitle || item.siteText || item.imageText || item.content)
    : readable(item) !== ''

// A text this long is worth saying what is in it; a shorter one is quicker
// read than summed up.
const LONG_CHARS = 3_000

// The words key points are written from, or null for an item that gets none.
export function longText({ content }: Item): string | null {
  if (!content || (!isMarkdown(content.source) && content.source !== 'file')) return null
  const text = isMarkdown(content.source) ? plainText(content.text) : content.text
  return text.length >= LONG_CHARS ? text : null
}

const needsPoints = (item: Item): boolean => !item.pointedAt && longText(item) !== null

// Whether an extract has anything a model that is on can read: text for the
// language model, a picture for the vision model. Text alone goes to the
// language model (remote.ts), so with only vision on it is not enough. Frames
// waiting from a fetch count: a video with no caption, title or cover was never
// extracted, and its frames waited for the start-up sweep.
function hasInput(item: Item, on: Record<Role, boolean>): boolean {
  const { text, pictures } = extractInput(item, on.vision ? readFrames(item.id) : [])
  return (on.llm && text !== '') || (on.vision && pictures.length > 0)
}

// More than show notes, which run to 3,000 characters (four shows' own pages,
// 2026-12-25): an essay somebody also reads aloud, or a page that already prints
// what was said. The transcript replaced those for good without a word.
const NOTES_CHARS = 4_000
const isLongRead = ({ content }: Item): boolean =>
  content?.source === 'article' && plainText(content.text).length > NOTES_CHARS

// Every step still owed, in order. A fetch that has been tried and failed is
// not owed: its own job is trying again, and the rest goes on without it. A
// PDF's read is its fetch: `fetchedAt` says its text has been got.
// Extract only when `opts.extract` says so (extractFollows): 011 left
// extracted_at null on every save, and a re-tag or an import must not have a
// model read them all again.
// Indexing is always owed, because this is asked when something has changed.
export function nextSteps(
  item: Item,
  on: Record<Role, boolean>,
  opts: { extract: boolean; transcribe?: boolean },
): Kind[] {
  const steps: Kind[] = []
  if (item.url && !item.fetchedAt && !item.fetchTries) steps.push('fetch')
  if (item.type === 'pdf' && !item.fetchedAt && !item.fetchTries) steps.push('read')
  // Before the rest, which read what it writes. Costs by the minute, so a long
  // one waits for the person (ASK_PAST), and only a save sets one off.
  const wanted = opts.transcribe && on.speech && soundOf(item) && !isLongRead(item)
  if (wanted && (item.audioSeconds ?? 0) <= ASK_PAST) steps.push('transcribe')
  if (opts.extract && !item.extractedAt && hasInput(item, on)) steps.push('extract')
  if (on.llm && !item.labelledAt && hasEvidence(item)) steps.push('label')
  if (on.llm && needsPoints(item)) steps.push('points')
  steps.push('index')
  return steps
}

// Whether an extract will follow this item's fetch. Only a save: work Kothai
// starts by itself never has a model read what was saved before (queueNext).
export const extractFollows = (reason: Trigger, on: Record<Role, boolean>): boolean =>
  reason === 'save' && (on.vision || on.llm)

export const rolesOn = (): Record<Role, boolean> => ({
  llm: ai.roleEnabled('llm'),
  embed: ai.roleEnabled('embed'),
  vision: ai.roleEnabled('vision'),
  speech: ai.roleEnabled('speech'),
})

// Whether a save from before 011 is still to be read for what it names. A deck
// whose slides have come since is, though its cover was: they are the post.
const owesGlance = (item: Item, on: Record<Role, boolean>): boolean =>
  !item.extractedAt && (!item.glancedAt || item.slides.length > 0) && hasInput(item, on)

// The person opened it: an old save is read then, once. One whose slides are still
// to come is read when they have (queueNext). A read that failed is not tried
// again by every opening. Answers whether it is being read.
export function readOnOpening(userId: string, id: string): boolean {
  const item = getItem(userId, id)
  if (!item || !owesGlance(item, rolesOn())) return false
  const has = jobKinds(id)
  if (has.has('extract') || has.has('fetch') || awaitsSlides(item)) return false
  queue(userId, id, 'extract', { priority: PRIORITY.waitedFor, reason: 'opened' })
  return true
}
const awaitsSlides = (item: Item): boolean =>
  /instagram\.com\/p\//i.test(item.url ?? '') && !item.slides.length && !item.slidesCheckedAt

// Queues the step after `job`. One that already has a job is passed over: it
// is waiting to be tried again, or has failed, and must not hold up the rest.
// But never the index: it ends every change, and one that failed before is for
// the text as it was then.
//
// Work Kothai starts by itself on items already saved ('boot') goes straight
// to the index. Having a model read what was saved before costs money, so it
// waits for the person to ask. Opening one is asking, once, for what it names:
// not for new labels.
export function queueNext(job: Job): void {
  if (job.kind === 'index') return
  const item = getItem(job.userId, job.itemId)
  if (!item) return
  // A text re-fetched short is owed no points, so nothing would ever write over
  // the ones it had: they would stay on the card, about words no longer there.
  if (item.points && longText(item) === null) patchItem(job.userId, job.itemId, { points: '' })
  const { priority, reason } = job
  const has = jobKinds(job.itemId)
  const on = rolesOn()
  const owed: Kind[] =
    reason === 'boot' || reason === 'opened'
      ? [...(reason === 'opened' && owesGlance(item, on) ? (['extract'] as const) : []), 'index']
      : nextSteps(item, on, { extract: extractFollows(reason, on), transcribe: reason === 'save' })
  // With nothing to label it from, a post keeps the tags its import gave it and
  // gets the one thing that is known for certain.
  if (
    job.kind === 'fetch' &&
    reason !== 'boot' &&
    reason !== 'opened' &&
    on.llm &&
    !hasEvidence(item) &&
    !item.tagsEdited
  )
    setTags(job.userId, item.id, withAccountTag(item.tags, item.account), { edited: false })
  const next = owed.find(k => k === 'index' || !has.has(k))
  if (next) queue(job.userId, job.itemId, next, { priority, reason })
}

// How a step ends: its result saved, its words made searchable and the next
// step queued, as one change.
// False when the job was no longer its own, and nothing was saved.
export const complete = (job: Job, save: () => void): boolean =>
  finish(job, () => {
    save()
    queueNext(job)
    if (job.kind !== 'index') writeWords(job.userId, job.itemId)
  })
