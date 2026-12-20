// Makes an item findable by its words, at once. It needs no model, so it is
// part of the same change as whatever was saved: left to the index job, which
// comes last, an import of a thousand reels could not be searched until the
// hour of fetching and labelling before it was over.
import { getItem } from '../core/db/items.ts'
import { transaction } from '../core/db/open.ts'
import { itemsWithoutPassages, replacePassages } from '../core/db/passages.ts'
import { passagesFor } from './passages.ts'

export function writeWords(userId: string, itemId: string): void {
  const item = getItem(userId, itemId)
  if (item) replacePassages(userId, itemId, passagesFor(item))
}

// A library moved or restored from 1.4 arrives without any.
export function writeMissingWords(userId: string): void {
  transaction(() => {
    for (const id of itemsWithoutPassages(userId)) writeWords(userId, id)
  })
}
