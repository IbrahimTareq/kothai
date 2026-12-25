// Measures listening and watching on real links: does each transcript reach its
// end, do its times land on the words, and does "Ask about this" cite the
// passage that holds the answer.
//
//   pnpm eval:transcripts <dir>
//
// The folder holds saves.txt, one link to a line, and its library is made there:
// never a copied one, whose waiting work would be paid for as well. A second run
// goes on from what the first saved. The models come from the environment
// (KOTHAI_AI_BASE_URL, KOTHAI_AI_API_KEY, KOTHAI_AI_SPEECH_MODEL and the rest),
// and every run pays for them.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { paragraphsOf, stamp } from '@kothai/api/transcript'
import { youtubeVideoId } from '@kothai/api/youtube'
import { citesAnswer, heardIn, normalise } from './eval/judge.ts'
import { isOneOf } from './eval/same-folder.ts'

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

const dir = process.argv[2] && path.resolve(process.argv[2])
if (!dir || !existsSync(path.join(dir, 'saves.txt'))) stop('Give a folder holding saves.txt, one link to a line.')
const links = readFileSync(path.join(dir, 'saves.txt'), 'utf8')
  .split('\n')
  .map(l => l.trim())
  .filter(Boolean)

// As in eval-search.ts: every server module is imported below this.
const before = { ...process.env }
process.env.KOTHAI_DATA_DIR = dir
const { resolveConfig, getAiConfig } = await import('../apps/server/config.ts')
if (isOneOf(dir, [resolveConfig(before).DATA_DIR, resolveConfig({}).DATA_DIR])) stop('That is the live library.')

const { db, openLibrary, ownerId } = await import('../apps/server/core/db/open.ts')
const { getItem } = await import('../apps/server/core/db/items.ts')
const { summariseUsage } = await import('../apps/server/core/db/usage.ts')
const settings = await import('../apps/server/core/db/settings.ts')
const ai = await import('../apps/server/ai/index.ts')
const { startUsageLog, withTrigger } = await import('../apps/server/ai/usage.ts')
const { saveCapture } = await import('../apps/server/capture.ts')
const { itemContext } = await import('../apps/server/find/ask.ts')
const { downloadAudio } = await import('../apps/server/lib/audio.ts')
const { runFfmpeg } = await import('../apps/server/lib/ffmpeg.ts')
const { downloadYouTubeAudio } = await import('../apps/server/lib/ytdlp.ts')
const { toItem } = await import('../apps/server/routes/wire.ts')
const { audioOf } = await import('../apps/server/understand/audio.ts')
const { startWork } = await import('../apps/server/understand/index.ts')
const { askForTranscript } = await import('../apps/server/understand/transcribe.ts')

openLibrary(path.join(dir, 'library.db'))
const userId = ownerId()
settings.nameSpeech(userId, getAiConfig().roles)
await ai.initProvider(settings.get(userId))
if (!ai.roleEnabled('llm')) stop('No chat model is set.')
// Claude serves none: captions and answers are still measured.
const speech = ai.roleEnabled('speech')
if (!speech) console.log('No speech model is set: only captions become transcripts, and no time is checked.')

const prompt = createInterface({ input: process.stdin, output: process.stdout })
console.log(`${links.length} links to save, and what is spoken in them to transcribe: about $0.27 an hour.`)
if ((await prompt.question('Go on? y/N ')).trim().toLowerCase() !== 'y') stop('Nothing saved.')
prompt.close()

startUsageLog()
startWork()
const ids: string[] = []
for (const url of links) ids.push((await saveCapture(userId, { kind: 'link', url })).item.id)

const waiting = () =>
  Number(db().prepare("SELECT count(*) AS n FROM jobs WHERE state IN ('waiting', 'running')").get()?.n)
const settle = async () => {
  for (let last = -1, n = waiting(); n; n = waiting()) {
    if (n !== last) console.log(`  ${n} steps left`)
    last = n
    await new Promise(r => setTimeout(r, 5_000))
  }
}
await settle()
// The long one waits to be asked for.
for (const id of ids) if (audioOf(getItem(userId, id)!).state === 'ask') askForTranscript(userId, id)
await settle()

const spoken = ids.flatMap(id => {
  const item = getItem(userId, id)!
  const audio = audioOf(item)
  const times = paragraphsOf(item.content?.text ?? '')
  const end = times.at(-1)?.seconds ?? 0
  const about = [audio.state, item.content?.source ?? 'no text', `${times.length} paragraphs`]
  about.push(`last at ${stamp(end)} of ${audio.seconds ? stamp(audio.seconds) : 'unknown'}`)
  console.log(`${item.title} (${item.url})\n  ${about.join(', ')}${audio.note ? `\n  ${audio.note}` : ''}`)
  return item.content?.source === 'transcript' ? [{ item, times, text: item.content.text }] : []
})
if (!spoken.length) stop('No transcript came of any of them.')

const words = (at: number, text: string) => {
  const from = text.slice(at)
  return from.slice(from.indexOf('] ') + 2).split('\n\n')[0]
}
const pick = <T>(from: T[]): T => from[Math.floor(Math.random() * from.length)]

// Ten paragraphs, spread over the saves. The sound is fetched anew, as the player
// does, and the ten seconds around each time are heard by themselves.
const sounds = path.join(dir, 'sounds')
mkdirSync(sounds, { recursive: true })
async function soundFile({ id, url, audioUrl }: (typeof spoken)[number]['item']): Promise<string> {
  const known = path.join(sounds, `${id}.txt`)
  if (existsSync(known)) return readFileSync(known, 'utf8')
  const own = path.join(sounds, id)
  mkdirSync(own, { recursive: true })
  const video = url ? youtubeVideoId(url) : null
  const file = await (video ? downloadYouTubeAudio(video, own) : downloadAudio(audioUrl!, own))
  writeFileSync(known, file)
  return file
}
const CHECKS = 10
let landed = 0
async function timesOf({ item, times, text }: (typeof spoken)[number], checks: number): Promise<void> {
  const sound = await soundFile(item)
  for (let i = 0; i < checks; i++) {
    const { seconds, at } = pick(times)
    const said = words(at, text)
    const clip = path.join(sounds, `${item.id}-${i}.mp3`)
    rmSync(clip, { force: true })
    const cut = ['-loglevel', 'error', '-nostdin', '-ss', String(Math.max(0, seconds - 5)), '-i', sound]
    await runFfmpeg('ffmpeg', [...cut, '-map', '0:a:0', '-t', '15', '-ac', '1', '-ar', '16000', clip], 60_000)
    const heard = await withTrigger('transcribe', () => ai.transcribe({ file: clip, seconds: 15 }))
    if (heardIn(said, heard)) landed++
    else
      console.log(
        `  missed ${stamp(seconds)} of ${item.title}\n    wanted "${said.slice(0, 80)}"\n    heard "${heard}"`,
      )
  }
}
// The saves side by side, each by itself in turn.
if (speech) {
  await Promise.all(spoken.map((s, i) => timesOf(s, Math.ceil((CHECKS - i) / spoken.length))))
  console.log(`Times: ${landed}/${CHECKS} land on their words`)
}

// The question is written by the model from one paragraph, with the words that
// answer it, and asked as the route asks it.
const DRAFT = `Write one question about the passage below that it alone answers, and copy from it the 3 to 8 words that answer it, exactly as written. Reply with JSON only: {"question": "...", "answer": "..."}. Do not name "the passage" in the question.`
async function draft(passage: string): Promise<{ question: string; answer: string } | null> {
  const { baseUrl, apiKey } = getAiConfig().roles.llm
  const model = getAiConfig().envModels.llm || settings.get(userId).llm
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: `${DRAFT}\n\n${passage}` }] }),
  })
  if (!res.ok) stop(`The question model answered ${res.status}: ${await res.text()}`)
  const said: string = ((await res.json()) as { choices: { message: { content: string } }[] }).choices[0].message
    .content
  const { question, answer } =
    /"question":\s*"(?<question>.+?)",\s*"answer":\s*"(?<answer>.+?)"\s*}/s.exec(said)?.groups ?? {}
  return answer && normalise(passage).includes(normalise(answer)) ? { question, answer } : null
}
let asked = 0
let cited = 0
async function askOf({ item, times, text }: (typeof spoken)[number]): Promise<void> {
  for (let n = 0; n < 3; n++) {
    let made = null
    for (let tries = 0; !made && tries < 5; tries++) made = await draft(words(pick(times).at, text))
    if (!made) continue
    const { question } = made
    asked++
    const answer = await withTrigger('ask', async () => {
      const found = await itemContext(userId, item, question, question)
      const contextNotes = found.map(f => ({ ...f.item, passages: f.passages }))
      const said = await ai.answerStream({ question, contextNotes, history: [] })
      const sources = found.map(f => ({ ...toItem(f.item), score: f.score, passages: f.passages }))
      return { said, ...citesAnswer(said, sources, made.answer) }
    })
    if (answer.cited) cited++
    else
      console.log(`  missed "${question}"\n    wanted "${made.answer}"\n    got "${answer.said.replace(/\s+/g, ' ')}"`)
  }
}
await Promise.all(spoken.map(askOf))
console.log(`Ask about this: ${cited}/${asked} cite the passage`)

// The drafted questions are the script's own calls, and not in the total.
const { totals, byStep } = summariseUsage(userId, 0)
console.log(`Kothai counted $${totals.costUsd?.toFixed(4)}, ${totals.costUnknownCalls} calls with no price`)
for (const s of byStep) console.log(`  ${s.key}: ${s.calls} calls, ${s.failed} failed, $${s.costUsd?.toFixed(4)}`)
process.exit(0)
