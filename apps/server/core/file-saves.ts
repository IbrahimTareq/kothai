// Puts saves in spaces and tags them for Ask, all at once, and takes all of it
// back again.
import { randomUUID } from 'node:crypto'
import type { Did } from '@kothai/api'
import { normalizeTags } from '../data/tags.ts'
import { writeWords } from '../understand/words.ts'
import * as chats from './db/chats.ts'
import { getItem, patchItem, setTags } from './db/items.ts'
import { PRIORITY, queue } from './db/jobs.ts'
import { transaction } from './db/open.ts'
import type { FiledSpace } from './db/sorts.ts'
import * as spaces from './db/spaces.ts'

export interface Filing {
  itemIds: string[] // best first
  space: string | null // by name: one of theirs, or a new one
  tags: string[]
}

const MAX_TAGS = 40 // as routes/items.ts

const key = (name: string | null) => name?.normalize('NFC').trim().toLowerCase()
export const sameName = (a: string, b: string | null): boolean => key(a) === key(b)
// The one of theirs a name means.
export const spaceNamed = (userId: string, name: string): spaces.Space | undefined =>
  spaces.all(userId).find(s => sameName(s.name, name))

// An item's own tags changed: search follows, as after an edit by hand.
function retag(userId: string, id: string, tags: string[]): void {
  setTags(userId, id, tags, { edited: true })
  writeWords(userId, id)
  queue(userId, id, 'index', { priority: PRIORITY.bulk, reason: 'tag-edit' })
}

// Null when there was nothing left to do: all of them were there already.
export function fileSaves(userId: string, filings: Filing[]): { did: Did; items: chats.FiledItems } | null {
  return transaction(() => {
    const did: Did = { id: randomUUID(), spaces: [], tags: [] }
    const items: chats.FiledItems = { spaces: [], tagged: [] }
    for (const { itemIds, space: name, tags } of filings) {
      if (!itemIds.length) continue
      if (name) {
        const theirs = spaceNamed(userId, name)
        const added = itemIds.filter(id => !theirs?.itemIds.includes(id))
        if (added.length) {
          const space = theirs ?? spaces.create(userId, { name })
          // Each goes in front of the last, so the best goes in at the end.
          spaces.addItems(userId, space.id, added.toReversed())
          did.spaces.push({ id: space.id, name: space.name, made: !theirs, count: added.length })
          items.spaces.push({
            id: space.id,
            added,
            wereOut: added.filter(id => theirs?.removedIds.includes(id)),
          })
        }
      }
      const wanted = normalizeTags(tags, { max: MAX_TAGS })
      for (const id of itemIds) {
        const item = getItem(userId, id)
        if (!item) continue
        const fresh = wanted.filter(t => !item.tags.includes(t)).slice(0, Math.max(0, MAX_TAGS - item.tags.length))
        if (!fresh.length) continue
        retag(userId, id, [...item.tags, ...fresh])
        items.tagged.push({ id, tags: fresh, edited: item.tagsEdited })
        for (const tag of fresh) {
          const known = did.tags.find(t => t.tag === tag)
          if (known) known.count++
          else did.tags.push({ tag, count: 1 })
        }
      }
    }
    return did.spaces.length || did.tags.length ? { did, items } : null
  })
}

// Takes saves back out of a space, and the space with them when it was made for
// them: unless the person has since made it their own.
export function takeBackFiled(userId: string, { id, added, later = [], wereOut, made }: FiledSpace): void {
  const space = spaces.takeBack(userId, id, [...added, ...later], wereOut)
  if (!space || !made) return
  const changed = space.name !== made.name || (space.description ?? '') !== made.description
  if (!changed) spaces.remove(userId, id, { unused: true })
}

// False when there is no such answer in this person's own chats. Undone already,
// it is left as it is.
export function undoFiling(userId: string, id: string, accountId: string): boolean {
  return transaction(() => {
    const show = chats.filing(accountId, id)
    if (!show) return false
    if (show.did.undone) return true
    for (const { id: spaceId, added, wereOut } of show.items.spaces) {
      const made = show.did.spaces.find(s => s.id === spaceId && s.made)
      takeBackFiled(userId, { id: spaceId, added, wereOut, made: made ? { name: made.name, description: '' } : null })
    }
    for (const { id: itemId, tags, edited } of show.items.tagged) {
      const item = getItem(userId, itemId)
      if (!item) continue
      retag(
        userId,
        itemId,
        item.tags.filter(t => !tags.includes(t)),
      )
      patchItem(userId, itemId, { tagsEdited: edited })
    }
    chats.setUndone(accountId, id)
    return true
  })
}
