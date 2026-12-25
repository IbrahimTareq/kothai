// Files a job leaves on disk for the next one, or for itself after a restart:
// a folder per item under data/, neither backed up nor in uploads.
import { existsSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR } from '../config.ts'

export function workFolder(name: string) {
  const root = path.join(DATA_DIR, name)
  // An id is never a path, and this folder is removed whole. basename alone let
  // '..' through, and clear would have removed the whole data folder.
  const of = (itemId: string): string => {
    if (!/^[\w-]+$/.test(itemId)) throw new Error(`not an item id: ${JSON.stringify(itemId)}`)
    return path.join(root, itemId)
  }
  return {
    of,
    clear: (itemId: string): Promise<void> => rm(of(itemId), { recursive: true, force: true }),
    // Which folders go is decided before the first await: start-up runs this
    // beside the job runner, and a folder a job makes after that is not among them.
    async sweep(keep: (itemId: string) => boolean): Promise<void> {
      if (!existsSync(root)) return
      const doomed = readdirSync(root).filter(id => !keep(id))
      await Promise.all(doomed.map(id => rm(path.join(root, id), { recursive: true, force: true })))
    },
  }
}

// An episode's pieces and what has been heard of them (understand/transcribe.ts).
// Here, since its item takes them with it (remove-item.ts).
export const audioFolder = workFolder('audio')
