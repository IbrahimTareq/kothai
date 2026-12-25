// Runs ffmpeg and ffprobe, for frames.ts and audio.ts. What a file may be
// opened as is theirs to say; this is how a run is started, stopped and ended.
import { spawn } from 'node:child_process'

class Failed extends Error {
  reason: 'missing' | 'timeout' | 'failed'
  constructor(reason: Failed['reason']) {
    super(`ffmpeg: ${reason}`)
    this.reason = reason
  }
}

export type FfmpegFailed = Failed

// Runs still going, by process group. The group is ffmpeg's own, so a server
// that exits does not take it along: one hook kills them all, as in ytdlp.ts.
const live = new Set<number>()
process.on('exit', () => {
  for (const pid of live)
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // The group is gone already.
    }
})

// One ffmpeg or ffprobe run, its stdout as text up to `outCap`. `missing` when
// the program is not installed, `timeout` at the deadline, `failed` on any other
// exit.
export function runFfmpeg(bin: string, args: string[], deadlineMs: number, outCap = 4_096): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      detached: true,
      // Only PATH: the server's environment holds its secrets.
      env: { PATH: process.env.PATH },
      // stderr is never read, so a file that makes ffmpeg complain on every
      // frame fills no buffer.
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    if (child.pid) live.add(child.pid)
    let out = ''
    child.stdout.on('data', (chunk: Buffer) => {
      if (out.length < outCap) out += chunk
    })
    let cut = false
    const timer = setTimeout(() => {
      cut = true
      // A negative pid is the group; 0 would be the server's own.
      if (child.pid)
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          // The group is gone already.
        }
    }, deadlineMs)
    let settled = false
    const settle = (reason: Failed['reason'] | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (child.pid) live.delete(child.pid)
      if (reason) reject(new Failed(reason))
      else resolve(out)
    }
    child.on('error', (e: NodeJS.ErrnoException) => settle(e.code === 'ENOENT' ? 'missing' : 'failed'))
    child.on('close', code => settle(cut ? 'timeout' : code === 0 ? null : 'failed'))
  })
}
