// An episode, an audio file or a video without captions, turned into its
// transcript. It costs money and takes minutes, so each piece's text is kept on
// disk as it comes: a server that stops at the fortieth minute goes on from
// there, and pays for no piece twice.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { transcriptOf } from '@kothai/api/transcript'
import * as ai from '../ai/index.ts'
import { UPLOAD_DIR } from '../config.ts'
import { fileNames, setPictures } from '../core/db/files.ts'
import { getItem, patchItem, setContent, touchItem } from '../core/db/items.ts'
import type { Item } from '../core/db/items.ts'
import { PRIORITY, queue, renew } from '../core/db/jobs.ts'
import type { Job } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { removeUnused } from '../core/uploads.ts'
import { audioFolder } from '../core/work-folder.ts'
import { cutAudio, downloadAudio } from '../lib/audio.ts'
import type { AudioPiece } from '../lib/audio.ts'
import { downloadYouTubeAudio } from '../lib/ytdlp.ts'
import { ASK_PAST, audioOf, soundOf } from './audio.ts'
import type { Sound } from './audio.ts'
import { complete } from './next-step.ts'

// What transcriptOf keeps (packages/api/src/transcript.ts).
const KEPT_SECONDS = 4 * 3600
// A sliver left after the last cut. A model asked about a tenth of a second
// answers 400, and that would fail the whole episode.
const TOO_SHORT = 0.5
const AT_ONCE = 2

interface Work {
  pieces: AudioPiece[]
  texts: Record<number, string> // by the piece's place
}
const listOf = (dir: string) => path.join(dir, 'done.json')

function readWork(dir: string): Work | null {
  if (!existsSync(listOf(dir))) return null
  const work: Work = JSON.parse(readFileSync(listOf(dir), 'utf8'))
  return work.pieces.every(p => existsSync(p.file)) ? work : null
}

// Whole or not at all: a server killed mid-write would otherwise leave a list
// that cannot be read, and every piece to be paid for again.
function keepWork(dir: string, work: Work): void {
  writeFileSync(`${listOf(dir)}.tmp`, JSON.stringify(work))
  renameSync(`${listOf(dir)}.tmp`, listOf(dir))
}

async function cutUp(sound: Sound, itemId: string): Promise<Work> {
  await audioFolder.clear(itemId)
  const dir = audioFolder.of(itemId)
  mkdirSync(dir, { recursive: true })
  const own = sound.from === 'file'
  const file = own
    ? path.join(UPLOAD_DIR, path.basename(sound.name))
    : await (sound.from === 'youtube' ? downloadYouTubeAudio(sound.id, dir) : downloadAudio(sound.url, dir))
  // A second over: that there was more is what the transcript has to say.
  const work: Work = { pieces: await cutAudio(file, dir, KEPT_SECONDS + 1), texts: {} }
  if (!own) rmSync(file, { force: true })
  keepWork(dir, work)
  return work
}

// Fills in the texts still missing. False when the job is no longer this run's:
// its item was deleted, and the rest of it is not worth paying for.
async function hear(job: Job, dir: string, work: Work): Promise<boolean> {
  const due = [...work.pieces.keys()].filter(
    i => !(i in work.texts) && work.pieces[i].at < KEPT_SECONDS && work.pieces[i].seconds >= TOO_SHORT,
  )
  let ours = renew(job, Date.now())
  const next = async () => {
    for (let i = due.shift(); ours && i !== undefined; i = due.shift()) {
      const { file, seconds } = work.pieces[i]
      const text = await ai.transcribe({ file, seconds }).catch(e => {
        due.length = 0 // the other stops after its own
        throw e
      })
      ours &&= renew(job, Date.now())
      if (!ours) return
      work.texts[i] = text
      keepWork(dir, work)
    }
  }
  // Both ended before a failure is passed on, or the one still running would
  // write into the next try's folder.
  const ended = await Promise.allSettled(Array.from({ length: AT_ONCE }, next))
  const failed = ended.find(e => e.status === 'rejected')
  if (failed && ours) throw failed.reason
  return ours
}

export async function transcribeJob(job: Job): Promise<void> {
  const { userId, itemId } = job
  const item = getItem(userId, itemId)
  const sound = item && soundOf(item)
  if (!sound || !ai.roleEnabled('speech')) return void complete(job, () => {})
  const dir = audioFolder.of(itemId)
  const work = readWork(dir) ?? (await cutUp(sound, itemId))
  const last = work.pieces.at(-1)
  const length = last ? Math.ceil(last.at + last.seconds) : 0
  // Cut short, it is as long as its feed said.
  const audioSeconds = length > KEPT_SECONDS ? Math.max(length, item.audioSeconds ?? 0) : length
  // Nobody knew how long it was until now, or its feed said less.
  if (audioSeconds > ASK_PAST && job.reason === 'save') {
    complete(job, () => patchItem(userId, itemId, { audioSeconds }))
    return audioFolder.clear(itemId)
  }
  if (!(await hear(job, dir, work))) {
    if (!getItem(userId, itemId)) await audioFolder.clear(itemId)
    return
  }
  const parts = work.pieces.map(({ at }, i) => ({ at, text: work.texts[i] ?? '' }))
  const text = transcriptOf(parts)
  const pictures = fileNames(userId, itemId).filter(n => n.startsWith('inline-'))
  const done = complete(job, () => {
    if (text) {
      setContent(userId, itemId, 'transcript', text)
      // The article a show's page held until now, and with it its pictures.
      setPictures(userId, itemId, 'inline', [])
    }
    const labelled = getItem(userId, itemId)?.labelledAt
    patchItem(userId, itemId, {
      audioSeconds,
      transcribedAt: new Date().toISOString(),
      ...(text ? {} : { audioNote: 'No speech was found in this episode.' }),
      // Labelled from its show notes meanwhile: now there is more to read.
      ...(text && labelled ? { labelledAt: null } : {}),
    })
  })
  if (!done) return
  await audioFolder.clear(itemId)
  await removeUnused(pictures)
}

// The button. A second press finds it waiting, and queues nothing.
export function askForTranscript(userId: string, id: string): Item | 'not_found' | 'no_audio' | 'speech_off' {
  return transaction(() => {
    const item = getItem(userId, id)
    if (!item) return 'not_found'
    const { state } = audioOf(item)
    if (state === 'none') return 'no_audio'
    if (state === 'off') return 'speech_off'
    if (state === 'ask' || state === 'failed') {
      queue(userId, id, 'transcribe', { priority: PRIORITY.now, reason: 'transcribe' })
      touchItem(userId, id)
    }
    return getItem(userId, id) ?? item
  })
}
