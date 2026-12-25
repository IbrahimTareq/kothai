// An episode becoming its transcript: the job, what sets it off, and what a
// stop halfway costs. The audio itself is test/server/lib/audio.test.ts.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import path from 'node:path'
import {
  add,
  asksForSound,
  calls,
  get,
  jobsLeft,
  model,
  NOTHING,
  process1,
  queue,
  reset,
  sound,
  u,
  web,
  work,
} from '../../helpers/work.ts'
import { paragraphsOf } from '@kothai/api/transcript'
import type { NewItem } from '../../../apps/server/core/db/items.ts'
import { addHighlight } from '../../../apps/server/core/db/annotations.ts'
import { setOriginal } from '../../../apps/server/core/db/files.ts'
import { setContent } from '../../../apps/server/core/db/items.ts'
import { removeItem } from '../../../apps/server/core/remove-item.ts'
import { trashItem } from '../../../apps/server/core/db/trash.ts'
import { stopJobs } from '../../../apps/server/core/jobs.ts'

const { audioOf } = await import('../../../apps/server/understand/audio.ts')
const { askForTranscript } = await import('../../../apps/server/understand/transcribe.ts')
const { readBacklog, relabel, relabelAll } = await import('../../../apps/server/understand/requests.ts')
const { queueMissing } = await import('../../../apps/server/core/db/library.ts')
const { startWork } = await import('../../../apps/server/understand/index.ts')

const PAGE = 'https://show.example/episodes/sleep'
const YT = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
const SOUND = 'https://cdn.example/a.mp3'
const FOLDER = path.join(process.env.KOTHAI_DATA_DIR ?? '', 'audio')
const left = () => (existsSync(FOLDER) ? readdirSync(FOLDER) : [])
const minutes = (n: number) => Array.from({ length: n }, (_, i) => ({ at: i * 60, seconds: 60 }))
const episodePage =
  (seconds: number | null = 2400) =>
  async () => ({
    ...NOTHING,
    siteTitle: 'Sleep',
    siteText: 'Show notes.',
    audio: { url: SOUND, seconds, notes: 'Show notes.' },
  })
const episode = (more: Partial<NewItem> = {}) =>
  add({ url: PAGE, fetchedAt: 'x', labelledAt: 'x', extractedAt: 'x', audioUrl: SOUND, audioSeconds: 2400, ...more }).id
const state = (id: string) => audioOf(get(id)).state

beforeEach(async () => {
  await reset()
  model.on = { llm: true, embed: true, vision: false, speech: true }
  model.perMinute = 0.0045
})

// ---- a save ----------------------------------------------------------------------

test('a saved episode is fetched, transcribed, labelled, summed up and indexed, in that order', async () => {
  web.page = episodePage()
  sound.pieces = minutes(3)
  const order: string[] = []
  const said = 'And so to bed. '.repeat(100)
  model.transcribe = async () => {
    order.push('transcribe')
    return said
  }
  model.classify = async () => {
    order.push('label')
    return { type: 'link', category: 'C', title: 'T', summary: 'S', tags: [] }
  }
  model.points = async () => {
    order.push('points')
    return ['One.', 'Two.', 'Three.']
  }
  const item = await process1({ url: PAGE })
  assert.deepEqual(order, ['transcribe', 'transcribe', 'transcribe', 'label', 'points'])
  assert.equal(item.content?.source, 'transcript')
  assert.deepEqual(
    paragraphsOf(item.content?.text ?? '').map(p => p.seconds),
    [0, 60, 120],
  )
  assert.ok(item.transcribedAt && item.labelledAt && item.pointedAt)
  assert.equal(item.siteText, 'Show notes.')
  assert.match(calls.classify[0].text, /And so to bed/)
  assert.deepEqual([asksForSound, left(), jobsLeft()], [[SOUND], [], []])
  assert.equal(state(item.id), 'done')
})

test('the card has its title while the transcript is still on its way', async () => {
  web.page = episodePage()
  let seen: unknown
  model.transcribe = async () => {
    const item = get(id)
    seen = [item.siteTitle, item.pending, state(id)]
    return 'Words.'
  }
  const { id } = add({ url: PAGE })
  queue(id, 'fetch')
  await work()
  assert.deepEqual(seen, ['Sleep', false, 'waiting'])
})

test('a model that takes an episode for a video does not make it one', async () => {
  web.page = episodePage()
  model.classify = async () => ({ type: 'video', category: 'C', title: 'T', summary: 'S', tags: [] })
  assert.equal((await process1({ url: PAGE })).type, 'link')
})

test('what an episode names is read from its show notes, not from its first ten minutes of adverts', async () => {
  web.page = episodePage()
  model.transcribe = async () => 'This show is brought to you by mattresses.'
  await process1({ url: PAGE })
  assert.match(calls.extract[0].text, /Show notes/)
  assert.doesNotMatch(calls.extract[0].text, /mattresses/)
})

// ---- a stop halfway ----------------------------------------------------------------

test('a restart carries on where it stopped, and pays for nothing twice', async () => {
  sound.pieces = minutes(10)
  let refuse = true
  model.transcribe = async ({ file }) => {
    if (refuse && path.basename(file) === 'p-0004.mp3') throw Object.assign(new Error('gone away'), { transient: true })
    return `Said in ${path.basename(file, '.mp3')}.`
  }
  const id = episode()
  queue(id, 'transcribe')
  await work()
  assert.deepEqual(jobsLeft(), ['transcribe waiting 1'])
  assert.equal(get(id).content, null)
  assert.deepEqual(left(), [id])
  const before = calls.transcribe.length
  refuse = false
  await work({ now: () => Date.now() + 61_000 })
  assert.equal(calls.transcribe.length, 11, 'ten pieces, and the one that failed again')
  assert.ok(before >= 5)
  assert.equal(new Set(calls.transcribe).size, 10)
  assert.equal(asksForSound.length, 1, 'nor is it downloaded twice')
  const text = get(id).content?.text ?? ''
  for (let i = 0; i < 10; i++) assert.ok(text.includes(`Said in p-000${i}.`), `piece ${i}`)
  assert.deepEqual(left(), [])
})

test('at most two pieces are on their way at once', async () => {
  sound.pieces = minutes(8)
  let now = 0
  let most = 0
  model.transcribe = async () => {
    most = Math.max(most, ++now)
    await new Promise(r => setTimeout(r, 3))
    now--
    return 'Words.'
  }
  queue(episode(), 'transcribe')
  await work()
  assert.equal(most, 2)
})

test('an episode deleted meanwhile is not paid for to its end', async () => {
  sound.pieces = minutes(20)
  const id = episode()
  model.transcribe = async () => {
    if (calls.transcribe.length === 4) trashItem(u, id)
    return 'Words.'
  }
  queue(id, 'transcribe')
  await work()
  assert.ok(calls.transcribe.length <= 6, `${calls.transcribe.length} pieces`)
  assert.deepEqual(left(), [])
})

test('its folder goes with its item, and at start when nothing waits for it', async () => {
  model.transcribe = async () => {
    throw Object.assign(new Error('gone away'), { transient: true })
  }
  const id = episode()
  queue(id, 'transcribe')
  await work()
  assert.deepEqual(left(), [id])
  await removeItem(u, id)
  assert.deepEqual(left(), [])
  const waiting = episode()
  queue(waiting, 'transcribe')
  await work()
  mkdirSync(path.join(FOLDER, 'left-behind'), { recursive: true })
  startWork()
  while (left().includes('left-behind')) await new Promise(r => setTimeout(r, 2))
  await stopJobs()
  assert.deepEqual(left(), [waiting])
})

// Out of credit for a day, then topped up: "Try again" after a restart paid for
// all ten again (final review of this work).
test('one that failed for good keeps what was paid for through a restart', async () => {
  sound.pieces = minutes(10)
  let refuse = true
  model.transcribe = async ({ file }) => {
    if (refuse && path.basename(file) === 'p-0008.mp3')
      throw Object.assign(new Error('no credit'), { transient: false })
    return 'Said.'
  }
  const id = episode()
  queue(id, 'transcribe')
  await work()
  assert.equal(state(id), 'failed')
  const paid = calls.transcribe.length
  startWork()
  await new Promise(r => setTimeout(r, 50))
  await stopJobs()
  refuse = false
  askForTranscript(u, id)
  await work()
  assert.equal(state(id), 'done')
  assert.equal(new Set(calls.transcribe).size, 10)
  assert.ok(calls.transcribe.length <= paid + 2, `${calls.transcribe.length} calls, ${paid} before`)
})

// ---- a page with something to read ----------------------------------------------------

test('a page long enough to read is replaced only when asked, and says so', async () => {
  const id = episode()
  setContent(u, id, 'article', 'An essay read aloud by its writer. '.repeat(150))
  queue(id, 'fetch')
  await work()
  assert.deepEqual([asksForSound, get(id).content?.source], [[], 'article'])
  assert.equal(state(id), 'ask')
  assert.equal(audioOf(get(id)).note, 'The transcript will replace the article here.')
  askForTranscript(u, id)
  await work()
  assert.deepEqual([state(id), get(id).content?.source, audioOf(get(id)).note], ['done', 'transcript', null])
})

test('show notes give way to the transcript', async () => {
  const id = episode({ fetchedAt: null })
  setContent(u, id, 'article', 'Notes of the show. '.repeat(100))
  web.page = episodePage()
  queue(id, 'fetch')
  await work()
  assert.equal(get(id).content?.source, 'transcript')
})

test('a page with a highlight keeps its words', async () => {
  const id = episode()
  setContent(u, id, 'article', 'Notes of the show.')
  addHighlight(u, id, 0, 5)
  assert.equal(askForTranscript(u, id), 'no_audio')
})

// ---- what there is to hear ---------------------------------------------------------

test('music adds no paragraph', async () => {
  sound.pieces = minutes(3)
  model.transcribe = async ({ file }) => (path.basename(file) === 'p-0001.mp3' ? '' : 'Words.')
  const id = episode()
  queue(id, 'transcribe')
  await work()
  assert.deepEqual(
    paragraphsOf(get(id).content?.text ?? '').map(p => p.seconds),
    [0, 120],
  )
})

test('an episode with no words at all says so, once', async () => {
  model.transcribe = async () => ''
  const id = episode({ labelledAt: null })
  queue(id, 'transcribe')
  await work()
  assert.deepEqual([get(id).content, get(id).audioNote], [null, 'No speech was found in this episode.'])
  assert.deepEqual([state(id), jobsLeft()], ['done', []])
  assert.ok(get(id).labelledAt, 'and the rest goes on without it')
  askForTranscript(u, id)
  await work()
  assert.equal(calls.transcribe.length, 1)
})

test('past four hours it stops, says so, and pays for no more', async () => {
  sound.pieces = [...minutes(240), { at: 14_400, seconds: 1 }]
  const id = episode({ audioSeconds: 20_000 })
  askForTranscript(u, id)
  await work()
  assert.equal(calls.transcribe.length, 240)
  assert.equal(get(id).content?.text.split('\n').at(-1), 'Only the first 4 hours were kept.')
})

// ---- when it waits for a word --------------------------------------------------------

test('two hours is transcribed without asking; a second more waits for the button', async () => {
  web.page = episodePage(7200)
  assert.equal(state((await process1({ url: PAGE })).id), 'done')
  await reset()
  model.on.speech = true
  model.perMinute = 0.0045
  web.page = episodePage(7201)
  const { id } = await process1({ url: PAGE })
  assert.deepEqual([asksForSound, get(id).content], [[], null])
  const { state: now, costUsd } = audioOf(get(id))
  assert.deepEqual([now, costUsd], ['ask', 0.54])
  assert.ok(get(id).labelledAt, 'labelled from its notes meanwhile')
  askForTranscript(u, id)
  assert.equal(state(id), 'waiting')
  askForTranscript(u, id)
  assert.deepEqual(jobsLeft(), ['transcribe waiting 0'], 'a second press queues nothing more')
  await work()
  assert.equal(state(id), 'done')
  assert.equal(calls.classify.length, 2, 'and labelled again, now that there is more to read')
})

test('one that never said how long it is waits too, once it turns out to be long', async () => {
  web.page = episodePage(null)
  sound.pieces = minutes(121)
  const { id } = await process1({ url: PAGE })
  assert.deepEqual([calls.transcribe, get(id).audioSeconds, state(id)], [[], 7260, 'ask'])
  assert.deepEqual([left(), jobsLeft()], [[], []])
  askForTranscript(u, id)
  await work()
  assert.deepEqual([calls.transcribe.length, state(id)], [121, 'done'])
})

test('with no speech model it is off, and connecting one transcribes nothing by itself', async () => {
  model.on.speech = false
  web.page = episodePage()
  const { id } = await process1({ url: PAGE })
  assert.deepEqual([state(id), asksForSound], ['off', []])
  assert.equal(askForTranscript(u, id), 'speech_off')
  model.on.speech = true
  queueMissing(u)
  await work()
  assert.deepEqual([state(id), asksForSound], ['ask', []])
})

test('one that failed for good can be asked for again', async () => {
  sound.download = async () => {
    throw Object.assign(new Error('Its host answered 404.'), { transient: false })
  }
  const id = episode()
  queue(id, 'transcribe')
  await work()
  assert.deepEqual([state(id), jobsLeft()], ['failed', ['transcribe failed 1']])
  sound.download = async (_url, dir) => path.join(dir, 'audio')
  askForTranscript(u, id)
  await work()
  assert.equal(state(id), 'done')
})

test('only a save or the button sets one off', async () => {
  const id = episode({ labelledAt: null })
  relabel(u, id)
  await work()
  relabelAll(u)
  await work()
  queueMissing(u)
  await work()
  const unread = episode({ labelledAt: null, url: `${PAGE}/2` })
  readBacklog(u)
  await work()
  for (const reason of ['import', 'restore', 'retag', 'boot'] as const) {
    queue(id, 'fetch', reason)
    await work()
  }
  assert.ok(get(unread).labelledAt)
  assert.deepEqual([asksForSound, calls.transcribe], [[], []])
})

test('an item with nothing to transcribe is not asked about', () => {
  assert.equal(askForTranscript(u, add().id), 'no_audio')
  assert.equal(askForTranscript(u, 'nope'), 'not_found')
})

// ---- YouTube and files ----------------------------------------------------------------

test('a YouTube video with no captions has its sound transcribed; one with captions never does', async () => {
  web.captions = async () => ({ text: null, done: true })
  const { id } = await process1({ url: YT, type: 'video' })
  assert.deepEqual(asksForSound, ['youtube dQw4w9WgXcQ'])
  assert.equal(get(id).content?.source, 'transcript')
  asksForSound.length = 0
  web.captions = async () => ({ text: '[0:00] never gonna', done: true })
  await process1({ url: `${YT}&t=1`, type: 'video' })
  assert.deepEqual(asksForSound, [])
})

test('a video whose captions failed only for now is left alone', async () => {
  web.captions = async () => ({ text: null, done: false })
  const { id } = await process1({ url: YT, type: 'video' })
  assert.deepEqual([asksForSound, state(id)], [[], 'none'])
})

test('an audio file is its own episode, transcribed from the file', async () => {
  const { id } = add({ type: 'audio', url: null, title: 'memo' })
  setOriginal(u, id, `orig-${id}.m4a`)
  assert.equal(audioOf(get(id)).src, `/api/v1/files/${get(id).original?.id}`)
  queue(id, 'transcribe')
  await work()
  assert.deepEqual([asksForSound, get(id).content?.source], [[], 'transcript'])
  assert.deepEqual([get(id).type, get(id).title], ['audio', 'Labelled title'], 'a model’s “link” does not make it one')
})

test('what a person typed is never replaced by a transcript', async () => {
  const id = episode()
  setContent(u, id, 'typed', 'my own words')
  assert.equal(askForTranscript(u, id), 'no_audio')
})
