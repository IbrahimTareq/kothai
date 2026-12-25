// A video post's frames, written by its fetch and read by its extract. They
// wait on disk between the two jobs, one folder per item.
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { workFolder } from '../core/work-folder.ts'

export const { of: framesDir, clear: clearFrames, sweep: sweepFrames } = workFolder('frames')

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
