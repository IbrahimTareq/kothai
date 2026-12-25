// An episode's audio: downloaded, told by its bytes, and cut at its pauses into
// pieces a speech model takes.
//
// In lib/ because the address comes from a page or a feed somebody else wrote,
// and so does the file: the guard is asked of every redirect, the size and the
// time are capped, and ffmpeg opens it only as the kind its own first bytes say
// it is, with files alone to read (frames.ts says what a playlist would do).
import { closeSync, openSync, readSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { type FfmpegFailed, runFfmpeg } from './ffmpeg.ts'
import { safeFetch, saveCapped } from './ssrf.ts'

const FAILURES = {
  too_big: 'The audio is too large to transcribe.',
  not_audio: 'The file is not audio Kothai can read (MP3, M4A, WAV or OGG).',
  missing: 'ffmpeg is not installed, so audio cannot be read.',
  timeout: 'The audio took too long to get.',
  failed: 'Could not read this audio.',
}

export class AudioFailed extends Error {
  reason: keyof typeof FAILURES
  // judge() in core/jobs.ts reads it: whether the job is tried again.
  transient: boolean
  constructor(reason: AudioFailed['reason'], transient = reason === 'timeout', detail = '') {
    super(FAILURES[reason] + detail)
    this.reason = reason
    this.transient = transient
  }
}

const DEMUXERS = { mp3: 'mp3', m4a: 'mov,mp4,m4a,3gp,3g2,mj2', wav: 'wav', ogg: 'ogg' }
export type AudioKind = keyof typeof DEMUXERS

// An MP4 names what is in it. A picture (HEIC, AVIF) is the same container.
const MP4_AUDIO = /^(M4A |M4B |mp4[12]|iso[m2-6]|dash)$/

// What the first bytes say a file is, never its name or the type it was sent as.
export function audioKind(head: Buffer): AudioKind | null {
  const at = (from: number, to: number) => head.toString('latin1', from, to)
  if (at(0, 3) === 'ID3') return 'mp3'
  if (at(0, 4) === 'OggS') return 'ogg'
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WAVE') return 'wav'
  if (at(4, 8) === 'ftyp') return MP4_AUDIO.test(at(8, 12)) ? 'm4a' : null
  // An MP3 with no tag opens on a frame: eleven set bits, then layer III and a
  // bit rate that exists. Raw AAC has the same eleven, with no layer.
  const [a = 0, b = 0, c = 0] = head
  return a === 0xff && (b & 0xe6) === 0xe2 && c >> 4 !== 0xf && c >> 4 !== 0 ? 'mp3' : null
}

function kindOf(file: string): AudioKind | null {
  const head = Buffer.alloc(16)
  const fd = openSync(file, 'r')
  try {
    return audioKind(head.subarray(0, readSync(fd, head)))
  } finally {
    closeSync(fd)
  }
}

// Downloads an episode into `dir` and resolves with its path. The caller owns
// `dir`; whatever fails leaves nothing in it. `net` exists for tests.
export async function downloadAudio(
  url: string,
  dir: string,
  opts: { maxBytes?: number; deadlineMs?: number; net?: Parameters<typeof safeFetch>[2] } = {},
): Promise<string> {
  const { maxBytes = 500_000_000, deadlineMs = 15 * 60_000 } = opts
  const file = join(dir, 'audio')
  // One signal for the redirects, the headers and the body.
  const signal = AbortSignal.timeout(deadlineMs)
  try {
    const res = await safeFetch(url, { signal, headers: { 'User-Agent': 'Kothai/1.0', Accept: 'audio/*' } }, opts.net)
    if (!res.ok) {
      await res.body?.cancel()
      const passes = res.status === 408 || res.status === 429 || res.status >= 500
      throw new AudioFailed('failed', passes, ` Its host answered ${res.status}.`)
    }
    if (!(await saveCapped(res, file, maxBytes))) throw new AudioFailed('too_big')
    if (!kindOf(file)) throw new AudioFailed('not_audio')
    return file
  } catch (e) {
    rmSync(file, { force: true })
    if (e instanceof AudioFailed) throw e
    if (signal.aborted) throw new AudioFailed('timeout')
    // The guard's refusals are final. What fetch itself throws is the network, as
    // is a name server that does not answer.
    if (e instanceof TypeError || (e as { code?: unknown }).code === 'EAI_AGAIN')
      throw new AudioFailed('failed', true, ' Its host could not be reached.')
    throw new AudioFailed('failed', false, ` ${e instanceof Error ? e.message : e}`)
  }
}

// Whether an MP4 holds moving pictures, and not only a cover (V leaves those out).
// Without ffprobe nobody can tell, and nothing here can transcribe it either.
export async function isFilm(file: string): Promise<boolean> {
  const args = ['-v', 'error', '-protocol_whitelist', 'file', '-f', DEMUXERS.m4a, '-select_streams', 'V']
  args.push('-show_entries', 'stream=index', '-of', 'csv=p=0', file)
  return (await runFfmpeg('ffprobe', args, 15_000).catch(() => '')).trim() !== ''
}

// Of the file cutAudio's first run wrote: 48,000 bits a second, always.
const secondsOf = (whole: string) => {
  const size = statSync(whole, { throwIfNoEntry: false })?.size
  if (!size) throw new AudioFailed('failed')
  return (size * 8) / 48_000
}

export interface AudioPiece {
  file: string
  at: number // where it starts in the whole, in seconds
  seconds: number
}

const MIN_PIECE = 30
const MAX_PIECE = 60

// Where to cut: in the longest pause between 30 and 60 seconds after the last
// cut, so that no word is halved, or at 60 where nobody pauses.
function cutsAt(pauses: [number, number][], total: number): number[] {
  const cuts: number[] = []
  let start = 0
  while (total - start > MAX_PIECE) {
    const [from, to] = [start + MIN_PIECE, start + MAX_PIECE]
    let best: [number, number] = [to, to]
    for (const [a, b] of pauses) {
      const [x, y] = [Math.max(a, from), Math.min(b, to)]
      if (y - x > best[1] - best[0]) best = [x, y]
    }
    start = (best[0] + best[1]) / 2
    cuts.push(start)
  }
  return cuts
}

// Cuts the first `maxSeconds` of `file` into pieces of 30 to 60 seconds in
// `dir`, as small speech audio: MP3, one channel, 16 kHz. Two runs: the first
// shrinks it and reports its pauses, the second only copies. `bin` exists for
// tests.
export async function cutAudio(
  file: string,
  dir: string,
  maxSeconds: number,
  opts: { bin?: string; deadlineMs?: number } = {},
): Promise<AudioPiece[]> {
  const kind = kindOf(file)
  if (!kind) throw new AudioFailed('not_audio')
  const { bin = 'ffmpeg', deadlineMs = 15 * 60_000 } = opts
  const whole = join(dir, 'whole.mp3')
  const quiet = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file']
  const run = (args: string[]) =>
    runFfmpeg(bin, [...quiet, ...args], deadlineMs, 10_000_000).catch((e: FfmpegFailed) => {
      throw new AudioFailed(e.reason)
    })
  try {
    // 0:a:0, since an episode often carries its cover as a video stream.
    const first = ['-f', DEMUXERS[kind], '-i', file, '-map', '0:a:0', '-t', String(maxSeconds)]
    first.push('-af', 'silencedetect=n=-30dB:d=0.3,ametadata=mode=print:file=-')
    // No bit reservoir: a piece's first frame would lean on one it was cut from.
    first.push('-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k', '-reservoir', '0', whole)
    const said = await run(first)
    const starts = [...said.matchAll(/silence_start=([\d.]+)/g)].map(m => Number(m[1]))
    const ends = [...said.matchAll(/silence_end=([\d.]+)/g)].map(m => Number(m[1]))
    // One still going when the audio ends is never closed, and is no place to cut.
    const pauses = ends.map((end, i): [number, number] => [starts[i], end])
    const cut = ['-f', 'mp3', '-i', whole, '-c', 'copy', '-f', 'segment']
    const total = secondsOf(whole)
    // With no times to cut at, the muxer cuts every two seconds of its own accord.
    cut.push('-segment_times', cutsAt(pauses, total).join(',') || String(total + MAX_PIECE))
    cut.push('-segment_list', 'pipe:1', '-segment_list_type', 'csv', join(dir, 'p-%04d.mp3'))
    const list = await run(cut)
    return [...list.matchAll(/^(p-\d+\.mp3),([\d.]+),([\d.]+)$/gm)].map(([, name, from, to]) => ({
      file: join(dir, name),
      at: Number(from),
      seconds: Number(to) - Number(from),
    }))
  } finally {
    rmSync(whole, { force: true })
  }
}
