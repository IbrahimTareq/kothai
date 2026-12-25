// The one save path: an item written immediately with heuristic metadata, and
// its first job queued behind it. Extracted from the route when a chat bot
// (since removed) arrived needing the identical sequence — a second copy
// would have drifted the first time either side changed.
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { deriveTitle, heuristicType } from './ai/normalise.ts'
import { restoreItem } from './bringback/trash.ts'
import { UPLOAD_DIR } from './config.ts'
import { setOriginal, setThumb } from './core/db/files.ts'
import { addItem, getItem, patchItem, selectItems } from './core/db/items.ts'
import type { Item, NewItem } from './core/db/items.ts'
import { PRIORITY, queue } from './core/db/jobs.ts'
import { findByCanonicalUrl, trashedAtLink } from './core/db/links.ts'
import { transaction } from './core/db/open.ts'
import { refused } from './lib/upload.ts'
import { shrinkThumb } from './links/fetch.ts'
import { extractFollows, nextSteps, rolesOn } from './understand/next-step.ts'
import { writeWords } from './understand/words.ts'

// `url` has already passed isLikelyUrl: the caller refuses anything else
// in its own words (a 400 on POST /items). A file's
// `type` and `ext` have been decided from its bytes by the caller.
export type SaveInput =
  | { kind: 'link'; url: string; note?: string }
  | { kind: 'note'; text: string }
  | { kind: 'file'; type: 'image' | 'pdf' | 'audio'; ext: string; path: string; name: string } // path: a temp file this call takes over

type FileInput = Extract<SaveInput, { kind: 'file' }>

const UNTITLED = { image: 'Untitled image', pdf: 'Untitled PDF', audio: 'Untitled recording' }

// A link's note is clipped as an edit of it is; a note card's text is the
// whole thing, so it gets far more room (routes/items.ts clips edits the same).
function columnsOf(input: SaveInput): Pick<NewItem, 'type' | 'title' | 'url' | 'note'> {
  if (input.kind === 'link') {
    const { url, note = '' } = input
    return { type: heuristicType(url), title: deriveTitle(url), url, note: note.slice(0, 4000) }
  }
  if (input.kind === 'note') {
    const note = input.text.trim().slice(0, 100_000)
    return { type: 'note', title: note.split('\n')[0].trim().slice(0, 120), url: null, note }
  }
  const title = input.name.replace(/\.[^.]*$/, '').trim() || UNTITLED[input.type]
  return { type: input.type, title, url: null }
}

// The file moved into uploads as the item's original and, for an image, a
// thumb made beside it, so `extract` reads it as it reads any link's cover.
// Every path written goes on `written`, for the caller to take back on failure.
async function moveIn(id: string, input: FileInput, written: string[]) {
  const original = `orig-${id}.${input.ext}`
  const at = path.join(UPLOAD_DIR, original)
  written.push(at)
  await rename(input.path, at)
  if (input.type !== 'image') return { original, thumb: null }
  // The upload decoded only its header: pixels behind it that do not decode
  // showed here, as a 500 with sharp's own message. That message now goes to
  // the log only: the refusal alone left no trace of why.
  const { data, ext, width, height } = await shrinkThumb(await readFile(at)).catch((e: unknown) => {
    console.error(`[capture] could not make a thumb of ${original}: ${e instanceof Error ? e.message : e}`)
    throw refused('unsupported_file')
  })
  const thumb = `meta-${id}.${ext}`
  written.push(path.join(UPLOAD_DIR, thumb))
  await writeFile(path.join(UPLOAD_DIR, thumb), data)
  return { original, thumb: { name: thumb, ratio: Math.round((width / height) * 1000) / 1000 } }
}

export async function saveCapture(
  userId: string,
  input: SaveInput,
  { clientId }: { clientId?: string } = {},
): Promise<{ item: Item; alreadySaved: boolean }> {
  const u = userId
  // A retry from the phone after a timeout: the first try got through, so
  // saving again would duplicate the item, and its file is a second copy.
  const known = clientId && byClient(u, clientId)
  if (known) {
    if (input.kind === 'file') await rm(input.path, { force: true })
    return { item: known, alreadySaved: true }
  }
  const id = randomUUID()
  const written = input.kind === 'file' ? [input.path] : []
  try {
    // Before the transaction, so it holds no I/O beyond SQLite. A link awaits
    // nothing here.
    const files = input.kind === 'file' ? await moveIn(id, input, written) : null
    // The item and its first job together: a server killed between the two would
    // otherwise leave a save that nothing ever does anything with.
    return transaction(() => {
      // In the same transaction as the insert, with nothing awaited between:
      // looked up before it, two saves of one link at once could both miss it
      // and make two cards, left apart until the next open's `mergeDuplicates`.
      const had = input.kind === 'link' && findByCanonicalUrl(u, input.url)
      if (had) return { item: saveAgain(u, had, input.note ?? ''), alreadySaved: true }
      const trashed = input.kind === 'link' && trashedAtLink(u, input.url)
      if (trashed) {
        restoreItem(u, trashed, { createdAt: new Date().toISOString() })
        // Recorded, as for any new save: the trash cleared the card's own, and a
        // retry that found the card only by its link would add the note again
        // once the person had reworded it.
        patchItem(u, trashed, { clientId })
        return { item: saveAgain(u, trashed, input.note ?? ''), alreadySaved: false }
      }
      addItem(u, { id, ...columnsOf(input), clientId: clientId ?? null })
      if (files) setOriginal(u, id, files.original)
      if (files?.thumb) setThumb(u, id, files.thumb)
      const on = rolesOn()
      const [first] = nextSteps(found(u, id), on, { extract: extractFollows('save', on), transcribe: true })
      // Labelled here rather than in the route, so a save by any way in counts
      // as a save: the chat bot's did too, through this function.
      queue(u, id, first, { priority: PRIORITY.now, reason: 'save' })
      writeWords(u, id)
      return { item: found(u, id), alreadySaved: false }
    })
  } catch (e) {
    // Settled, not all: a removal that fails must not hide why the save did.
    await Promise.allSettled(written.map(f => rm(f, { force: true })))
    // Two tries of one share at the same moment both got past the look-up
    // above, and the items_client index let only one in: this is the other.
    const first = clientId && byClient(u, clientId)
    if (first) return { item: first, alreadySaved: true }
    throw e
  }
}

const DAY = 86_400_000

// A link saved again is the card already there, which keeps its place on the
// board, unless it was in the trash (saveCapture). For one on the board the
// save's client id is not recorded: the card keeps its own, and the
// column is unique. So a retry of this save finds the card by its link, not
// its id, and a note already in the card's note is not added a second time.
function saveAgain(userId: string, id: string, note: string): Item {
  const card = found(userId, id)
  // Clipped as a first save clips it. The clip bounds each addition, not the
  // card's note: every save with new text can add up to 4,000 characters more.
  const added = note.trim().slice(0, 4000)
  if (added && !card.note.includes(added)) {
    patchItem(userId, id, { note: card.note ? `${card.note}\n\n${added}` : added })
    writeWords(userId, id)
    queue(userId, id, 'index', { priority: PRIORITY.edit, reason: 'save' })
  }
  // Saved again because it changed, perhaps: a page read over a day ago is read
  // again, and one read since is not fetched twice for a double tap.
  if (!card.fetchedAt || Date.now() - Date.parse(card.fetchedAt) > DAY)
    queue(userId, id, 'fetch', { priority: PRIORITY.now, reason: 'save' })
  return found(userId, id)
}

const byClient = (userId: string, clientId: string): Item | undefined =>
  selectItems(userId, 'AND i.client_id = ?', clientId)[0]

function found(userId: string, id: string): Item {
  const item = getItem(userId, id)
  if (!item) throw new Error('the new item is gone')
  return item
}
