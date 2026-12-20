// Files in data/uploads that nothing refers to any more.
import { unlink } from 'node:fs/promises'
import path from 'node:path'
import { UPLOAD_DIR } from '../config.ts'
import { isFileUsed } from './db/files.ts'

// Asked of the database first, not assumed: a picture is named after its item,
// so a restore can bring back an item whose own download is still running, and
// throwing that late download away must not take the restored picture with it.
// A file that is already gone is not a failure.
export async function removeUnused(names: string[]): Promise<void> {
  await Promise.all(names.filter(n => !isFileUsed(n)).map(n => unlink(path.join(UPLOAD_DIR, n)).catch(() => {})))
}
