// Frames from a downloaded video, for extract to read.
//
// In lib/ because the video comes from someone else's post, and ffmpeg opens
// whatever a playlist names: an HLS or concat file saved under a video name
// makes it read local files, or anything on the network, into the frames that
// are then sent on to be described. So the demuxer is forced from the
// extension, never guessed from the content, and ffmpeg may open files only.
import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { extname, join } from 'node:path'

const DEMUXERS: Record<string, string> = {
  '.mp4': 'mov,mp4,m4a,3gp,3g2,mj2',
  '.mov': 'mov,mp4,m4a,3gp,3g2,mj2',
  '.webm': 'matroska,webm',
}

const FAILURES = {
  missing: 'ffmpeg is not installed, so videos cannot be read.',
  timeout: 'The video took too long to read.',
  refused: 'Not a video Kothai can read.',
  failed: 'Could not read this video.',
}

type Reason = keyof typeof FAILURES

export class FramesFailed extends Error {
  reason: Reason
  // judge() in core/jobs.ts reads it. The same file fails the same way again.
  transient = false
  constructor(reason: Reason) {
    super(FAILURES[reason])
    this.reason = reason
  }
}

// One frame each 2 s, at least 3 and at most 24, at even steps from the start.
export function frameTimes(duration: number): number[] {
  const n = Math.min(24, Math.max(3, Math.ceil(duration / 2)))
  return Array.from({ length: n }, (_, i) => Math.round((i * duration * 10) / n) / 10)
}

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

// JPEGs 512 px wide into `dir`, each with the second it was taken at. A video
// shorter than `duration` gives fewer: they keep the first times. `bin` exists
// for tests.
export function pullFrames(
  video: string,
  dir: string,
  duration: number,
  opts: { bin?: string; deadlineMs?: number } = {},
): Promise<{ file: string; at: number }[]> {
  const demuxer = DEMUXERS[extname(video)]
  // A duration of 0 or none made the rate Infinity or NaN.
  if (!demuxer || !Number.isFinite(duration) || duration <= 0) return Promise.reject(new FramesFailed('refused'))
  const times = frameTimes(duration)
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file', '-f', demuxer]
  args.push('-i', video, '-vf', `fps=${times.length / duration},scale=512:-2`)
  args.push('-frames:v', String(times.length), '-q:v', '4', join(dir, 'f-%02d.jpg'))
  return new Promise((resolve, reject) => {
    const child = spawn(opts.bin ?? 'ffmpeg', args, {
      detached: true,
      // Only PATH: the server's environment holds its secrets.
      env: { PATH: process.env.PATH },
      // Nothing is read from its output, so a file that makes ffmpeg complain
      // on every frame fills no buffer.
      stdio: 'ignore',
    })
    if (child.pid) live.add(child.pid)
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
    }, opts.deadlineMs ?? 60_000)
    let settled = false
    const settle = (reason: Reason | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (child.pid) live.delete(child.pid)
      if (reason) return reject(new FramesFailed(reason))
      const frames = readdirSync(dir)
        .filter(n => /^f-\d+\.jpg$/.test(n))
        .sort()
      resolve(frames.map((name, i) => ({ file: join(dir, name), at: times[i] })))
    }
    child.on('error', (e: NodeJS.ErrnoException) => settle(e.code === 'ENOENT' ? 'missing' : 'failed'))
    child.on('close', code => settle(cut ? 'timeout' : code === 0 ? null : 'failed'))
  })
}
