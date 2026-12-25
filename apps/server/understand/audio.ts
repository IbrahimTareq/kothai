// What an item says of its audio: where it plays from, and how far its
// transcript is. Asked of the item as it is, so a model connected or a job
// finished since shows at once.
import type { ItemAudio } from '@kothai/api'
import * as ai from '../ai/index.ts'
import type { Item } from '../core/db/items.ts'
import { jobState } from '../core/db/job-progress.ts'
import { youtubeVideoId } from '@kothai/api/youtube'

// Longer than this, an episode waits for the person's word: one six-hour stream
// shared by accident must not be a surprise on a bill.
export const ASK_PAST = 2 * 3600

export type Sound = { from: 'url'; url: string } | { from: 'file'; name: string } | { from: 'youtube'; id: string }

// What there is to transcribe, or null: there is no audio, or its words are
// already here. A person's own text is never replaced. A YouTube video counts
// once its fetch is over and found it has no captions. An article with
// highlights keeps its words: they would mark nothing in a transcript.
export function soundOf(item: Item): Sound | null {
  const { content, original, audioUrl: url } = item
  if (item.transcribedAt || content?.source === 'transcript' || content?.source === 'typed') return null
  if (content?.source === 'article' && item.highlights.length) return null
  if (item.type === 'audio') return original && { from: 'file', name: original.name }
  if (url) return { from: 'url', url }
  const id = item.url && item.fetchedAt && !content ? youtubeVideoId(item.url) : null
  return id ? { from: 'youtube', id } : null
}

// What a transcription would cost, to the cent.
function costOf(seconds: number | null): number | null {
  const perMinute = seconds === null ? null : ai.speechPrice()
  return perMinute === null || seconds === null ? null : Math.round((seconds / 60) * perMinute * 100) / 100
}

export function audioOf(item: Item): ItemAudio {
  const { audioSeconds: seconds, audioNote: note } = item
  const src = item.type === 'audio' && item.original ? `/api/v1/files/${item.original.id}` : item.audioUrl
  const as = (state: ItemAudio['state'], costUsd: number | null = null): ItemAudio => ({
    src,
    seconds,
    state,
    note:
      state === 'ask' && item.content?.source === 'article' ? 'The transcript will replace the article here.' : note,
    costUsd,
  })
  if (item.transcribedAt || item.content?.source === 'transcript') return as('done')
  if (!soundOf(item)) return as('none')
  const job = jobState(item.id, 'transcribe')
  if (job && job !== 'failed') return as('waiting')
  if (!ai.roleEnabled('speech')) return as('off')
  return as(job ? 'failed' : 'ask', costOf(seconds))
}
