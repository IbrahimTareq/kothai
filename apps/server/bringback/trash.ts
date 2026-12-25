// What happens to the trash: an item comes back, or is deleted for good, by
// hand or when its thirty days are up.
import { getItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { PRIORITY, queue } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { expiredTrash, listTrash, setKept, untrashItem } from '../core/db/trash.ts'
import { removeItem } from '../core/remove-item.ts'
import { nextSteps, rolesOn } from '../understand/next-step.ts'
import { writeWords } from '../understand/words.ts'

const DAY_MS = 86_400_000
const KEPT_MS = 30 * DAY_MS

// 30 less the whole days since it was deleted. None once they are up, until
// housekeeping comes round.
export const daysLeft = (deletedAt: string): number =>
  Math.max(0, Math.ceil((Date.parse(deletedAt) + KEPT_MS - Date.now()) / DAY_MS))

// Null when it is not in this user's trash. Counts as keeping it, or the next
// pile would offer it again. Not with `kept: false`, for undoing a pile
// (piles.ts), which leaves the item as it was.
export function restoreItem(
  userId: string,
  id: string,
  { kept = true, ...opts }: { createdAt?: string; kept?: boolean } = {},
): Item | null {
  return transaction(() => {
    if (!untrashItem(userId, id, opts)) return null
    if (kept) setKept(userId, id, new Date().toISOString())
    writeWords(userId, id)
    const item = getItem(userId, id)
    if (!item) throw new Error(`item ${id} is gone`)
    // Not 'save': every save from before 011 has extracted_at null, and restored
    // as a save each was read by a paid model, a video downloaded for it first,
    // though old saves wait for the person to ask. Its chain is a save's without
    // the extract (extractFollows). A trashed link saved again gets one only if
    // that save fetches it again, which takes a last fetch over a day old
    // (saveAgain in capture.ts).
    const how = { priority: PRIORITY.edit, reason: 'restore' } as const
    // As if never tried: a fetch that has failed is not owed, because its own
    // job is trying again, and that job went when the item was trashed.
    queue(userId, id, nextSteps({ ...item, fetchTries: 0 }, rolesOn(), { extract: false })[0], how)
    // Outside the steps above, and set only while a picture is still to come.
    if (item.imageSource && !item.thumb) queue(userId, id, 'image', how)
    return getItem(userId, id)
  })
}

// All at once, not one after another: removeItem changes the library before it
// first waits, so every item is wiped before a restore can get in. Waiting for
// each one's files in turn, an item restored meanwhile was next on the list, and
// removeItem deletes a live item too.
const wipe = (items: { userId: string; id: string }[]): Promise<boolean[]> =>
  Promise.all(items.map(i => removeItem(i.userId, i.id)))

// What was deleted up to `through`, a `deletedAt` as listTrash gave it. What went
// in later was never on the screen the person emptied, and was wiped with the
// rest. Answers how many.
export const emptyTrash = async (userId: string, through: string): Promise<number> => {
  const shown = listTrash(userId).filter(i => i.deletedAt <= through)
  return (await wipe(shown.map(({ id }) => ({ userId, id })))).length
}

export async function wipeExpired(now = Date.now()): Promise<void> {
  await wipe(expiredTrash(new Date(now - KEPT_MS).toISOString()))
}
