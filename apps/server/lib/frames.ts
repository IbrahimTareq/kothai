// Frames from a downloaded video, for extract to read.
//
// In lib/ because the video comes from someone else's post, and ffmpeg opens
// whatever a playlist names: an HLS or concat file saved under a video name
// makes it read local files, or anything on the network, into the frames that
// are then sent on to be described. So the demuxer is forced from the
// extension, never guessed from the content, and ffmpeg may open files only.
import { readdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { type FfmpegFailed, runFfmpeg } from './ffmpeg.ts'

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

const run = (bin: string, args: string[], deadlineMs: number): Promise<string> =>
  runFfmpeg(bin, args, deadlineMs).catch((e: FfmpegFailed) => {
    throw new FramesFailed(e.reason)
  })

// JPEGs 512 px wide into `dir`, each with the second it was taken at. A video
// shorter than `duration` gives fewer: they keep the first times. `bin` exists
// for tests.
export async function pullFrames(
  video: string,
  dir: string,
  duration: number,
  opts: { bin?: string; deadlineMs?: number } = {},
): Promise<{ file: string; at: number }[]> {
  const demuxer = DEMUXERS[extname(video)]
  // A duration of 0 or none made the rate Infinity or NaN.
  if (!demuxer || !Number.isFinite(duration) || duration <= 0) throw new FramesFailed('refused')
  const times = frameTimes(duration)
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file', '-f', demuxer]
  args.push('-i', video, '-vf', `fps=${times.length / duration},scale=512:-2`)
  args.push('-frames:v', String(times.length), '-q:v', '4', join(dir, 'f-%02d.jpg'))
  await run(opts.bin ?? 'ffmpeg', args, opts.deadlineMs ?? 60_000)
  const frames = readdirSync(dir)
    .filter(n => /^f-\d+\.jpg$/.test(n))
    .sort()
  return frames.map((name, i) => ({ file: join(dir, name), at: times[i] }))
}

// The video's length in seconds, read from the file itself: yt-dlp 2026.12.12
// gives an Instagram reel no duration, and without one no reel got frames.
// Opened with the same guards as pullFrames, for the same reason.
export async function probeDuration(video: string, opts: { bin?: string; deadlineMs?: number } = {}): Promise<number> {
  const demuxer = DEMUXERS[extname(video)]
  if (!demuxer) throw new FramesFailed('refused')
  const args = ['-v', 'error', '-protocol_whitelist', 'file', '-f', demuxer]
  args.push('-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', video)
  const duration = Number((await run(opts.bin ?? 'ffprobe', args, opts.deadlineMs ?? 15_000)).trim())
  // ffprobe prints N/A for a file it opened but could not time.
  if (!Number.isFinite(duration) || duration <= 0) throw new FramesFailed('failed')
  return duration
}
