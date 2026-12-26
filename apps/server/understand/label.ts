// A title, summary, category and tags from a language model, read from all the
// item carries by now.
import * as ai from '../ai/index.ts'
import { getItem, patchItem, setTags } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import type { Job } from '../core/db/jobs.ts'
import * as spaces from '../core/db/spaces.ts'
import { tagCounts } from '../core/db/tags.ts'
import { extractHashtags, withAccountTag } from '../data/tags.ts'
import { isInstagramPost } from '../lib/ytdlp.ts'
import { embedKey } from './embed-key.ts'
import { complete, readable } from './next-step.ts'
import { matchTags } from './tag-match.ts'
import { inLibrarySpelling } from './tidy-tags.ts'
import { windowsOf } from './windows.ts'

// The prompt takes the first 3,000 characters (classifyUserPrompt). Of what was
// said in a talk that would be its first minutes, so it is given parts of the
// whole, after at most half as much of what its page says.
const LABEL_CHARS = 3_000
// Shown 60, it made up a new tag for what the 61st already said.
const KNOWN_TAGS = 200
function toLabel(item: Item): string {
  if (item.content?.source !== 'transcript') return readable(item)
  const page = readable({ ...item, content: null }).slice(0, LABEL_CHARS / 2)
  return `${page}\n\n${windowsOf(item.content.text, LABEL_CHARS - page.length - 2)}`
}

export async function label(job: Job): Promise<void> {
  const { userId } = job
  const item = getItem(userId, job.itemId)
  if (!item || !ai.roleEnabled('llm')) return void complete(job, () => {})
  const text = readable(item)
  const { title, summary, category, type, tags } = await ai.classify({
    text: toLabel(item),
    now: new Date().toISOString(),
    knownTags: [...tagCounts(userId).keys()].slice(0, KNOWN_TAGS),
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
    // Nor an episode, which some shows also film: called a video, its page was a
    // picture to press with no transcript under it.
    const retype = (now.type === 'link' || now.type === 'video') && !now.audioUrl ? { type } : {}
    // A note's title is its first line, as the person wrote it (spec §3).
    const retitle = now.type === 'note' ? {} : { title }
    patchItem(userId, item.id, { ...retitle, summary, category, ...retype, labelledAt })
    // As it is now: an edit made while the model was thinking wins, as every
    // hand edit does. An import's Instagram queue gave people minutes to make
    // one, and the model's tags then replaced it.
    if (now.tagsEdited) return
    // A handle is an identity, not a topic: added as it is, never judged or
    // matched to a neighbour.
    const all = withAccountTag(inLibrarySpelling(tagCounts(userId), matched), now.account)
    setTags(userId, item.id, all, { edited: false })
    spaces.autoAdd(userId, item.id, all)
  })
}
