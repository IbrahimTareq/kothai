// Folds the cards that share a link into the oldest of them. A save of a link
// already saved now finds its first card (capture.ts), but libraries made
// before that, and backups of them, hold a card for every save. Runs when the
// library opens and after a restore, and loses nothing: the kept card takes
// every tag, note, highlight, space and picture its copies had.
import { saveBackup } from '../backups.ts'
import { moveHighlights, reanchor } from './db/annotations.ts'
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

// `backUp`: a copy of the library is kept first, when there is anything to
// merge, because the first open after an upgrade merges a whole library by
// itself. A restore passes false: it has just kept the library it replaced,
// and the one merged is the backup it was given.
export async function mergeDuplicates({ backUp }: { backUp: boolean }): Promise<MergeReport> {
  transaction(rekeyLinks)
  if (backUp && duplicateGroups().length) {
    try {
      await saveBackup('before-merge')
    } catch (e) {
      // Left for the next start rather than merged with no way back, and the
      // library still opens: a full disk must not lock anyone out of Kothai.
      // The log alone left a full disk unnoticed, start after start; it was
      // also sent to the chat bot, which is gone. A disk too full for this
      // backup is too full for the daily one, and that failure shows in the
      // app as a banner (backups.ts).
      console.error('[library] did not merge cards that share a link, as no backup could be made first:', e)
      return { groups: 0, merged: 0 }
    }
  }
  const unused: string[] = []
  // One transaction for every group: a merge that fails part-way would
  // otherwise leave some cards folded and the rest not, with files already
  // moved between them.
  const report = transaction(() => {
    const groups = duplicateGroups()
    let merged = 0
    for (const { userId, ids } of groups) {
      const cards = ids.map(id => found(userId, id))
      const [keeper, ...losers] = cards
      const text = bestText(cards)
      for (const loser of losers) {
        // Read before fold deletes the loser and its rows.
        unused.push(...fileNames(userId, loser.id))
        unused.push(...fold(userId, found(userId, keeper.id), loser, text))
        merged++
      }
      writeWords(userId, keeper.id)
      queue(userId, keeper.id, 'index', { priority: PRIORITY.bulk, reason: 'boot' })
    }
    return { groups: groups.length, merged }
  })
  // Only once the merge is saved: removed before, a failure would roll the
  // cards back to files that are gone. Its own failure is not the merge's:
  // let through, it was logged as cards that "stay as they are" when they had
  // merged, and a restore counted them unmerged.
  await removeUnused(unused).catch(e =>
    console.error('[library] merged cards that shared a link, but could not remove the files they no longer use:', e),
  )
  if (report.merged) console.log(`[library] merged ${report.merged} cards that shared a link into ${report.groups}`)
  return report
}

// For the merge's callers, which go on without it. One transaction, so a
// merge that fails leaves the library as it was. Let through, it stopped the
// server at start with a stack trace and Docker restarted it into the same
// failure, and it answered a restore that had worked with a 500.
export function mergeFailed(e: unknown): void {
  const why = e instanceof Error ? e.message : String(e)
  console.error(
    `[library] could not merge cards that share a link: ${why}; they stay as they are and the merge is tried again next start`,
  )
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
  // A copy's 1.4 note text that is not the one kept is the only copy of
  // someone's own words: it goes into the note, as the note itself does. It
  // was once deleted with its card.
  const typed = text.content?.source === 'typed' ? text.content.text : ''
  const theirs = loser.content?.source === 'typed' && text.id !== loser.id ? loser.content.text : ''
  let note = keeper.note
  // As a second save of the link adds its note (capture.ts).
  for (const added of [loser.note.trim(), theirs.trim()])
    if (added && !note.includes(added) && !typed.includes(added)) note = note ? `${note}\n\n${added}` : added
  const patch: Patch = { note }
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
  // After the text above is settled: they are found again in the one kept.
  moveHighlights(userId, loser.id, keeper.id)
  reanchor(userId, keeper.id, found(userId, keeper.id).content?.text ?? '')
  forgetItem(userId, loser.id)
  deleteItem(userId, loser.id)
  return replaced
}
