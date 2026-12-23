// Whether a folder is one of these, by device and inode. Comparing path strings
// let `Data` on a case-insensitive disk, or a link to data/, through the guard
// that keeps the search eval off the live library.
import { statSync } from 'node:fs'

const identity = (dir: string): string | null => {
  const s = statSync(dir, { throwIfNoEntry: false })
  return s ? `${s.dev}:${s.ino}` : null
}

export const isOneOf = (dir: string, others: string[]): boolean => {
  const id = identity(dir)
  return id !== null && others.some(other => identity(other) === id)
}
