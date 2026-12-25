// Measures search on a private COPY of a library: does the right item come back
// in the top 5, and does the passage a citation opens hold the answer.
//
//   pnpm eval:search <copy-dir>
//   pnpm eval:search <copy-dir> --margin-sweep   sets find/floor.ts's MARGIN
//   pnpm eval:search <copy-dir> --ask <n>        real answers to the first n
//
// --ask also needs the chat model (KOTHAI_AI_BASE_URL, KOTHAI_AI_API_KEY,
// KOTHAI_AI_LLM_MODEL), and pays for it. With the chat model set, every run
// re-ranks as Ask does (find/rerank.ts) and pays for that; without it, search's
// own order is measured. Run --margin-sweep with the chat model unset: it tunes
// the meaning floor, and re-ranking would sit in every margin's numbers and
// cost nine times over.
//
// The folder holds library.db, uploads/ and questions.json. The embedding model
// comes from the environment:
//
//   KOTHAI_AI_EMBED_BASE_URL=https://api.openai.com/v1
//   KOTHAI_AI_EMBED_API_KEY=...
//   KOTHAI_AI_EMBED_MODEL=text-embedding-3-small
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { bestFirst, chooseMargin, citesAnswer, judge, report } from './eval/judge.ts'
import { isOneOf } from './eval/same-folder.ts'
import type { Question, Ranked, SweepRow } from './eval/judge.ts'

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { ask: { type: 'string' }, 'margin-sweep': { type: 'boolean' } },
})
const asking = values.ask === undefined ? 0 : Number(values.ask)
if (values.ask !== undefined && !(Number.isInteger(asking) && asking > 0))
  stop('--ask takes how many answerable questions to ask: a whole number.')

const dir = positionals[0] && path.resolve(positionals[0])
if (!dir || !existsSync(path.join(dir, 'library.db')))
  stop('Give the folder of a copied library: one holding library.db, uploads/ and questions.json.')

// The server reads its data folder from the environment when first imported, so
// every server module is imported below this, and the live folder is worked out
// from the environment as it was.
const before = { ...process.env }
process.env.KOTHAI_DATA_DIR = dir
const { resolveConfig, getAiConfig } = await import('../apps/server/config.ts')
// The repo's data/ too, wherever the environment points.
if (isOneOf(dir, [resolveConfig(before).DATA_DIR, resolveConfig({}).DATA_DIR]))
  stop('That is the live library. Copy it first and give the copy.')

// Read before anything is spent on embedding.
const questions: Question[] = JSON.parse(readFileSync(path.join(dir, 'questions.json'), 'utf8'))
const asked = questions.filter(q => q.expect.length && q.answer).slice(0, asking)
const used = asking ? asked : questions

const { openLibrary, ownerId } = await import('../apps/server/core/db/open.ts')
const { listItems } = await import('../apps/server/core/db/items.ts')
const { withoutVector } = await import('../apps/server/core/db/passages.ts')
const settings = await import('../apps/server/core/db/settings.ts')
const ai = await import('../apps/server/ai/index.ts')
const { embedKey } = await import('../apps/server/understand/embed-key.ts')
const { answerContext } = await import('../apps/server/find/ask.ts')
const { search } = await import('../apps/server/find/search.ts')
const { ASK_ITEMS, CANDIDATES, rerank } = await import('../apps/server/find/rerank.ts')
const { RERANK_PROMPT } = await import('../apps/server/ai/rerank.ts')
const { MARGIN, controlScores, measureFloor, median } = await import('../apps/server/find/floor.ts')
const { answerSystemPrompt } = await import('../apps/server/ai/prompts.ts')
const { toItem } = await import('../apps/server/routes/wire.ts')
const { embed } = await import('../apps/server/understand/index-item.ts')

openLibrary(path.join(dir, 'library.db'))
const userId = ownerId()
await ai.initProvider(settings.get(userId))
// Not searchKey, which is null while the copy still lists index jobs: every
// passage is embedded below. Words alone would still give numbers, and they
// would pass for the baseline, so no model ends the run.
const key = embedKey(userId)
if (!key || !getAiConfig().roles.embed.baseUrl)
  stop('No embedding model. Set KOTHAI_AI_EMBED_BASE_URL, KOTHAI_AI_EMBED_API_KEY and KOTHAI_AI_EMBED_MODEL.')
if (asking && !ai.roleEnabled('llm'))
  stop('--ask needs the chat model. Set KOTHAI_AI_BASE_URL, KOTHAI_AI_API_KEY and KOTHAI_AI_LLM_MODEL.')

await confirmSpend(key)
await embedLibrary(key)
// Measured on the copy as the app measures it, so the run judges the floor the
// library would get, not a number of its own.
const floor = await measureFloor(userId, key)
console.log(`Floor: ${floor.toFixed(3)}`)

// Once each: the floor only filters, so one vector serves every margin. A
// failed one ends the run: the app falls back on words there, which would be
// measured as if it were the whole search.
const vectors = new Map<string, number[]>()
for (const q of used) vectors.set(q.id, await ai.embedText(q.q, { mode: 'query' }))
const vectorOf = (q: Question): number[] => vectors.get(q.id)!

if (values['margin-sweep']) await sweep(floor - MARGIN)
else if (asking) await askCheck()
else console.log(report(await judged(floor), questions))

// What Ask would put in front of the answer model, as the route finds it:
// search's candidates, as the model re-ranks them when the chat model is set.
async function shown(q: Question, floor: number) {
  const meaning = { model: key!, vector: vectorOf(q), floor }
  const candidates = search({ userId, text: q.q, use: 'ask', meaning, top: CANDIDATES })
  const hits = await rerank(userId, q.q, candidates, ASK_ITEMS)
  return { hits, found: answerContext(userId, hits) }
}

// The one part later tasks change. What Ask gives the answer model, with each
// item's passages in the order they were ranked (eval/judge.ts).
async function rank(q: Question, floor: number): Promise<Ranked[]> {
  const { hits, found } = await shown(q, floor)
  return bestFirst(hits, found)
}

// One question at a time, as people ask: ninety re-rank calls at once would be
// refused by a rate limit, and each refusal measured as search's own order.
async function judged(floor: number) {
  const verdicts = []
  for (const q of questions) verdicts.push(judge(q, await rank(q, floor)))
  return verdicts
}

// Each margin over the noise the app measured, as the floor the library would
// get with it (spec §3). The noise is measured again with the controls embedded
// anew, and from each half of them: a floor that moves more than STEADY between
// those is noise itself, and no margin on top of it means anything.
async function sweep(noise: number): Promise<void> {
  const STEADY = 0.03
  const scores = await controlScores(userId, key!)
  // A second copy of the module starts with no control vectors kept, so its
  // measure embeds them again rather than reusing the first one's.
  const fresh = '../apps/server/find/floor.ts?again'
  const again: typeof import('../apps/server/find/floor.ts') = await import(fresh)
  const half = scores.length / 2
  const floors = [
    ['as the app measured it', noise],
    ['measured again, controls re-embedded', median(await again.controlScores(userId, key!))],
    ['first half of the controls', median(scores.slice(0, half))],
    ['second half of the controls', median(scores.slice(half))],
  ] as const
  console.log('Noise (median of the controls’ best scores):')
  for (const [how, value] of floors) console.log(`  ${value.toFixed(3)}  ${how}`)
  const spread = Math.max(...floors.map(f => f[1])) - Math.min(...floors.map(f => f[1]))

  const none = questions.filter(q => !q.expect.length)
  const answerable = questions.length - none.length
  const rows: SweepRow[] = []
  for (let i = 0; i < 9; i++) {
    const margin = i / 100
    const verdicts = await judged(noise + margin)
    const byId = new Map(verdicts.map(v => [v.id, v]))
    const kept = (q: Question) => byId.get(q.id)!
    rows.push({
      margin,
      none: none.filter(q => kept(q).found).length,
      found: questions.filter(q => q.expect.length && kept(q).found).length,
      cited: verdicts.filter(v => v.cited).length,
    })
  }
  console.log(`\nmargin  floor  empty/${none.length}  found/${answerable}  cited/${answerable}`)
  for (const r of rows)
    console.log(
      `${r.margin.toFixed(2).padEnd(8)}${(noise + r.margin).toFixed(3).padEnd(7)}${String(r.none).padEnd(10)}${String(r.found).padEnd(10)}${r.cited}`,
    )

  if (spread > STEADY)
    stop(`\nThe noise moved by ${spread.toFixed(3)} across those measures, more than ${STEADY}: no margin chosen.`)
  const { margin, clean } = chooseMargin(rows, none.length)
  console.log(
    clean
      ? `\nChosen: ${margin.toFixed(2)}, the smallest that leaves all ${none.length} no-answer questions empty and loses no find.`
      : `\nNo margin leaves all ${none.length} no-answer questions empty without losing a find. Nearest: ${margin.toFixed(2)}.`,
  )
}

// Real answers, by the route's own steps (routes/ask.ts): the found passages to
// the chat model, its [n] opened as the app opens them. Cited when one of the
// passages it cites holds the answer.
async function askCheck(): Promise<void> {
  const misses: string[] = []
  for (const q of asked) {
    const { found } = await shown(q, floor)
    const answer = await ai.answerStream({
      question: q.q,
      contextNotes: found.map(f => ({ ...f.item, passages: f.passages })),
      history: [],
    })
    const sources = found.map(f => ({ ...toItem(f.item), score: f.score, passages: f.passages }))
    const { numbers, cited } = citesAnswer(answer, sources, q.answer)
    if (!cited)
      misses.push(
        `  ${q.id} ${q.q}\n    cites ${numbers.map(n => `[${n}]`).join(' ') || 'nothing'}, wanted "${q.answer}"\n    ${answer.replace(/\s+/g, ' ')}`,
      )
  }
  console.log(`Ask: ${asked.length - misses.length}/${asked.length} cite the right passage`)
  if (misses.length) console.log(`Misses (${misses.length}):\n${misses.join('\n')}`)
}

// Every run pays for the question vectors, and the first for the library's as
// well, so this asks each time, before the first paid call.
async function confirmSpend(model: string): Promise<void> {
  const missing = listItems(userId).flatMap(item => withoutVector(item.id, model))
  const size = (texts: string[]) => texts.reduce((n, t) => n + t.length, 0)
  const library = size(missing.map(p => p.text))
  // The floor's twenty short questions are left out: a few hundred tokens.
  const questioned = size(used.map(q => q.q))
  const tokens = Math.round((library + questioned) / 4)
  const embedding = (tokens * 0.02) / 1e6
  console.log(
    `To embed with ${model}:\n` +
      `  ${missing.length} passages without a vector, ${library} characters\n` +
      `  ${used.length} questions, ${questioned} characters\n` +
      `About ${tokens} tokens; at $0.02 per million (text-embedding-3-small) that is $${embedding.toFixed(4)}.`,
  )
  // The chat model's prices, for the answers and the re-rank alike.
  const priced = (tokensIn: number, tokensOut: number) => (tokensIn * 0.15 + tokensOut * 0.6) / 1e6
  const llm = getAiConfig().envModels.llm ?? 'the chat model'
  const charged = (what: string, tokensIn: number, tokensOut: number) => {
    console.log(
      `To ${what} with ${llm}:\n` +
        `  about ${tokensIn} tokens in and ${tokensOut} out; at $0.15 and $0.60 per million (gpt-4o-mini) that is $${priced(tokensIn, tokensOut).toFixed(4)}.`,
    )
    return priced(tokensIn, tokensOut)
  }
  let chat = 0
  // Every ranking is re-ranked once the chat model is set, the sweep's once for
  // each of its nine margins. Each: the prompt, two clipped passages of every
  // candidate with its title and number (about 60 characters), and the question
  // in; a list of numbers out.
  if (ai.roleEnabled('llm')) {
    const calls = used.length * (values['margin-sweep'] ? 9 : 1)
    const each = RERANK_PROMPT.length + CANDIDATES * 2 * (1000 + 60)
    chat += charged(`re-rank ${calls} times`, Math.round((calls * each + questioned) / 4), calls * 20)
  }
  if (asked.length) {
    // Each answer at its most: the instructions, a full context (find/ask.ts's
    // CONTEXT_CHARS, 12,000 characters) and the question in; a long answer out.
    const tokensIn = Math.round((asked.length * (answerSystemPrompt().length + 12_000) + questioned) / 4)
    chat += charged(`answer ${asked.length} questions`, tokensIn, asked.length * 500)
  }
  if (chat) console.log(`In all $${(embedding + chat).toFixed(4)}.`)
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const reply = await prompt.question('Go on? y/N ')
  prompt.close()
  if (reply.trim().toLowerCase() !== 'y') stop('Nothing embedded.')
}

// Item by item through the server's own step, so what is embedded is what the
// app embeds. A refusal fails that item's job there; here it is counted.
async function embedLibrary(model: string): Promise<void> {
  const items = listItems(userId).filter(item => withoutVector(item.id, model).length)
  let refused = 0
  for (const [i, item] of items.entries()) {
    try {
      await embed(item, model, async () => {})
    } catch (e) {
      if ((e as { code?: string }).code !== 'bad_request') throw e
      refused += withoutVector(item.id, model).length
    }
    if ((i + 1) % 100 === 0) console.log(`  ${i + 1}/${items.length} items`)
  }
  if (refused) console.log(`${refused} passages were refused by the model and have no vector.`)
}
