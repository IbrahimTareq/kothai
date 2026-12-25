// What an item says of its audio: where it plays from, and how far its
// transcript is. Asked of the item as it is, so a model connected or a job
// finished since shows at once.
import type { ItemAudio } from '@kothai/api'
import * as ai from '../ai/index.ts'
import type { Item } from '../core/db/items.ts'

// What a transcription would cost. To the cent it is quoted at.
function costOf(seconds: number | null): number | null {
  const perMinute = seconds === null ? null : ai.speechPrice()
  return perMinute === null || seconds === null
    ? null
    : Math.round(((seconds / 60) * perMinute + Number.EPSILON) * 100) / 100
}

export function audioOf(item: Item): ItemAudio {
  const { audioUrl: src, audioSeconds: seconds, audioNote: note } = item
  const as = (state: ItemAudio['state'], costUsd: number | null = null): ItemAudio => ({
    src,
    seconds,
    state,
    note,
    costUsd,
  })
  if (item.transcribedAt || item.content?.source === 'transcript') return as('done')
  if (!src) return as('none')
  if (!ai.roleEnabled('speech')) return as('off')
  return as('ask', costOf(seconds))
}
