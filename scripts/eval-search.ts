// Measures search on a private COPY of a library: does the right item come back
// in the top 5, and does the passage a citation opens hold the answer.
//
//   pnpm eval:search <copy-dir>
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
import { judge, report } from './eval/judge.ts'
import { isOneOf } from './eval/same-folder.ts'
import type { Question, Ranked } from './eval/judge.ts'

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { ask: { type: 'string' }, 'margin-sweep': { type: 'boolean' } },
})
if (values['margin-sweep']) stop('--margin-sweep is not available until Task 8.')
if (values.ask !== undefined) stop('--ask is not available until Task 9.')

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

const { openLibrary, ownerId } = await import('../apps/server/core/db/open.ts')
const { listItems } = await import('../apps/server/core/db/items.ts')
const { withoutVector } = await import('../apps/server/core/db/passages.ts')
const settings = await import('../apps/server/core/db/settings.ts')
const ai = await import('../apps/server/ai/index.ts')
const { embedKey } = await import('../apps/server/understand/embed-key.ts')
const { answerContext } = await import('../apps/server/find/ask.ts')
const { search } = await import('../apps/server/find/search.ts')
const { measureFloor } = await import('../apps/server/find/floor.ts')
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

await confirmSpend(key)
await embedLibrary(key)
// Measured on the copy as the app measures it, so the run judges the floor the
// library would get, not a number of its own.
const floor = await measureFloor(userId, key)
console.log(`Floor: ${floor.toFixed(3)}`)

const verdicts = []
for (const q of questions) verdicts.push(judge(q, await rank(q.q, key, floor)))
console.log(report(verdicts, questions))

// The one part later tasks change. What Ask gives the answer model, so
// passages[0] is the first passage of an item it is shown. A failed question vector ends the run: the app falls back on
// words there, which would be measured as if it were the whole search.
async function rank(question: string, model: string, floor: number): Promise<Ranked[]> {
  const vector = await ai.embedText(question, { mode: 'query' })
  const hits = search({ userId, text: question, use: 'ask', meaning: { model, vector, floor } })
  return answerContext(userId, hits).map(f => ({
    itemId: f.item.id,
    passages: f.passages.map(({ id, text }) => ({ id, text })),
  }))
}

// Every run pays for the question vectors, and the first for the library's as
// well, so this asks each time, before the first paid call.
async function confirmSpend(model: string): Promise<void> {
  const missing = listItems(userId).flatMap(item => withoutVector(item.id, model))
  const size = (texts: string[]) => texts.reduce((n, t) => n + t.length, 0)
  const library = size(missing.map(p => p.text))
  // The floor's twenty short questions are left out: a few hundred tokens.
  const asked = size(questions.map(q => q.q))
  const tokens = Math.round((library + asked) / 4)
  console.log(
    `To embed with ${model}:\n` +
      `  ${missing.length} passages without a vector, ${library} characters\n` +
      `  ${questions.length} questions, ${asked} characters\n` +
      `About ${tokens} tokens; at $0.02 per million (text-embedding-3-small) that is $${((tokens * 0.02) / 1e6).toFixed(4)}.`,
  )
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
