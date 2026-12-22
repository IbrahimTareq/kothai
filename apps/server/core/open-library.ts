// Opens the library when the server starts, moving it first if it is still in
// the database an older version used, and merging the cards in it that share a link.
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR, UPLOAD_DIR } from '../config.ts'
import { moveLibrary, MoveError } from './db/move.ts'
import { openLibrary } from './db/open.ts'
import { mergeDuplicates, mergeFailed } from './merge-duplicates.ts'

export async function openOrMoveLibrary(): Promise<void> {
  mkdirSync(UPLOAD_DIR, { recursive: true })
  const file = path.join(DATA_DIR, 'library.db')
  const old = path.join(DATA_DIR, 'kothai.db')
  if (!existsSync(file)) {
    if (existsSync(old)) {
      console.log('[library] moving your library into the new database…')
      const { items, spaces, chats } = moveLibrary(old, file, UPLOAD_DIR)
      console.log(
        `[library] moved ${items} items, ${spaces.length} spaces and ${chats} chats. kothai.db was not changed; keep it until you are happy with the new version.`,
      )
    } else if (existsSync(path.join(DATA_DIR, 'notes.json'))) {
      // Starting empty beside someone's whole library would look like losing it.
      throw new MoveError(
        'This library is from a very old version of Kothai. Open it once with Kothai 1.4, which updates it, and then start this version.',
      )
    }
  }
  openLibrary(file)
  // A library from before a second save of a link found its first card holds
  // a card for each save.
  await mergeDuplicates({ backUp: true }).catch(mergeFailed)
}
