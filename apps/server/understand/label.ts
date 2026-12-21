// A title, summary, category and tags from a language model, read from all the
// item carries by now.
import * as ai from '../ai/index.ts'
import { getItem, patchItem, setTags } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import * as spaces from '../core/db/spaces.ts'
import { topTags } from '../core/db/tags.ts'
import { extractHashtags, withAccountTag } from '../data/tags.ts'
import { isInstagramPost } from '../links/instagram.ts'
import { embedKey } from './embed-key.ts'
import { complete } from './next-step.ts'
import { matchTags } from './tag-match.ts'

const readable = (i: Item): string =>
  [i.url, i.siteTitle, i.siteText, i.content?.text, i.imageText].filter(Boolean).join('\n\n')

export async function label(job: Job): Promise<void> {
  const { userId } = job
  const item = getItem(userId, job.itemId)
  if (!item || !ai.roleEnabled('llm')) return void complete(job, () => {})
  const text = readable(item)
  const { title, summary, category, type, tags } = await ai.classify({
    text,
    now: new Date().toISOString(),
    knownTags: topTags(userId),
    // The poster's own hashtags are candidates, not tags: as many are noise
    // (#fyp) as are topics, and the model tells them apart.
    candidateTags: item.url && isInstagramPost(item.url) ? extractHashtags(item.siteText) : [],
  })
  const key = embedKey(userId)
  const matched = key ? await matchTags(userId, key, tags) : tags
  complete(job, () => {
    const now = getItem(userId, item.id)
    if (!now) return
    // Its page arrived while the model was reading the bare address: still owed
    // a label, from what there is to read now.
    const labelledAt = readable(now) === text ? new Date().toISOString() : null
    // The model only tells a link from a video. A note, an image or a PDF is
    // what it was saved as: taking the model's word made each one a link.
    const retype = now.type === 'link' || now.type === 'video' ? { type } : {}
    patchItem(userId, item.id, { title, summary, category, ...retype, labelledAt })
    // As it is now: an edit made while the model was thinking wins, as every
    // hand edit does. An import's Instagram queue gave people minutes to make
    // one, and the model's tags then replaced it.
    if (now.tagsEdited) return
    // A handle is an identity, not a topic: added as it is, never judged or
    // matched to a neighbour.
    const all = withAccountTag(matched, now.account)
    setTags(userId, item.id, all, { edited: false })
    spaces.autoAdd(userId, item.id, all)
  })
}
