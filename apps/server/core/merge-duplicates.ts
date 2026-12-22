// Folds the cards that share a link into the oldest of them. A save of a link
// already saved now finds its first card (capture.ts), but libraries made
// before that, and backups of them, hold a card for every save. Runs when the
// library opens and after a restore, and loses nothing: the kept card takes
// every tag, note, space and picture its copies had.
import { fileNames, moveFiles } from './db/files.ts'
import { duplicateGroups, rekeyLinks } from './db/duplicates.ts'
import { deleteItem, getItem, patchItem, setContent, setTags } from './db/items.ts'
import type { Item, Patch } from './db/items.ts'
import { PRIORITY, queue } from './db/jobs.ts'
import { transaction } from './db/open.ts'
import { forgetItem, moveMembership } from './db/spaces.ts'
import { removeUnused } from './uploads.ts'
import { textLength } from '../understand/fetch.ts'
import { writeWords } from '../understand/words.ts'

export interface MergeReport {
  groups: number
  merged: number // cards folded away
}

// Taken from a copy only where the kept card has none.
const FILLED = ['summary', 'siteTitle', 'siteText', 'siteName', 'account', 'imageText'] as const

export async function mergeDuplicates(): Promise<MergeReport> {
  const unused: string[] = []
  // One transaction for every group: a merge that fails part-way would
  // otherwise leave some cards folded and the rest not, with files already
  // moved between them.
  const report = transaction(() => {
    rekeyLinks()
    const groups = duplicateGroups()
    let merged = 0
    for (const { userId, ids } of groups) {
      const cards = ids.map(id => found(userId, id))
      const [keeper, ...losers] = cards
      const text = bestText(cards)
      for (const loser of losers) {
        unused.push(...fileNames(userId, loser.id), ...fold(userId, found(userId, keeper.id), loser, text))
        merged++
      }
      writeWords(userId, keeper.id)
      queue(userId, keeper.id, 'index', { priority: PRIORITY.bulk, reason: 'boot' })
    }
    return { groups: groups.length, merged }
  })
  // Only once the merge is saved: removed before, a failure would roll the
  // cards back to files that are gone.
  await removeUnused(unused)
  if (report.merged) console.log(`[library] merged ${report.merged} cards that shared a link into ${report.groups}`)
  return report
}

function found(userId: string, id: string): Item {
  const item = getItem(userId, id)
  if (!item) throw new Error(`item ${id} is gone`)
  return item
}

// A 1.4 note's own words first, which nothing replaces; else the most words.
// A tie goes to the older card.
function bestText(cards: Item[]): Item {
  const typed = cards.find(c => c.content?.source === 'typed')
  return typed ?? cards.reduce((best, c) => (textLength(c) > textLength(best) ? c : best))
}

// Answers the names of the kept card's files the loser's replaced.
function fold(userId: string, keeper: Item, loser: Item, text: Item): string[] {
  setTags(userId, keeper.id, [...new Set([...keeper.tags, ...loser.tags])], {
    edited: keeper.tagsEdited || loser.tagsEdited,
  })
  // As a second save of the link adds its note (capture.ts).
  const added = loser.note.trim()
  const patch: Patch = {}
  if (added && !keeper.note.includes(added)) patch.note = keeper.note ? `${keeper.note}\n\n${added}` : added
  for (const k of FILLED) if (!keeper[k] && loser[k]) patch[k] = loser[k]
  patchItem(userId, keeper.id, patch)
  moveMembership(userId, loser.id, keeper.id)
  const replaced: string[] = []
  if (!keeper.thumb && loser.thumb) replaced.push(...moveFiles(userId, loser.id, keeper.id, 'thumb'))
  if (!keeper.slides.length && loser.slides.length) replaced.push(...moveFiles(userId, loser.id, keeper.id, 'slide'))
  if (text.id === loser.id && loser.content) {
    // The article's pictures with it: its Markdown links to them by id.
    replaced.push(...moveFiles(userId, loser.id, keeper.id, 'inline'))
    setContent(userId, keeper.id, loser.content.source, loser.content.text)
  }
  forgetItem(userId, loser.id)
  deleteItem(userId, loser.id)
  return replaced
}
