// Deleting an item touches four things: the item, its place in every space, the
// files it brought into uploads, and what a transcription had got to.
import { fileNames } from './db/files.ts'
import { deleteItem } from './db/items.ts'
import { transaction } from './db/open.ts'
import { forgetItem } from './db/spaces.ts'
import { removeUnused } from './uploads.ts'
import { audioFolder } from './work-folder.ts'

export async function removeItem(userId: string, id: string): Promise<boolean> {
  const names = fileNames(userId, id)
  const gone = transaction(() => {
    if (!deleteItem(userId, id)) return false
    forgetItem(userId, id)
    return true
  })
  if (gone) await Promise.all([removeUnused(names), audioFolder.clear(id)])
  return gone
}
