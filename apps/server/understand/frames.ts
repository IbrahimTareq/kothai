// A video post's frames, written by its fetch and read by its extract. They
// wait on disk between the two jobs, one folder per item.
import { existsSync, readdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR } from '../config.ts'

const ROOT = path.join(DATA_DIR, 'frames')

// basename: an id is never a path, and this one is removed whole.
export const framesDir = (itemId: string): string => path.join(ROOT, path.basename(itemId))

// Named f-<ms>.jpg, so the time each was taken at outlives the run that took it.
export function readFrames(itemId: string): { file: string; at: number }[] {
  const dir = framesDir(itemId)
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .flatMap(name => {
      const ms = /^f-(\d+)\.jpg$/.exec(name)?.[1]
      return ms ? [{ file: path.join(dir, name), at: Number(ms) / 1000 }] : []
    })
    .sort((a, b) => a.at - b.at)
}

export const clearFrames = (itemId: string): Promise<void> => rm(framesDir(itemId), { recursive: true, force: true })

// Which folders go is decided before the first await: start-up runs this
// beside the job runner, and a folder a fetch makes after that is not among them.
export async function sweepFrames(keep: (itemId: string) => boolean): Promise<void> {
  if (!existsSync(ROOT)) return
  const doomed = readdirSync(ROOT).filter(name => !keep(name))
  await Promise.all(doomed.map(name => rm(path.join(ROOT, name), { recursive: true, force: true })))
}
