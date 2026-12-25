// How close in meaning a passage has to be to count at all, measured on each
// library for each embedding model.
//
// Comparing always returns the closest, however far they are, so a question the
// library has nothing on ("what is the capital of Mongolia") used to fill the
// answer prompt with ten unrelated reels, and the model dutifully talked about
// them instead of saying nothing is saved on this. A floor is what lets such a
// question reach the prompt with an empty context, which the system prompt
// already knows how to handle.
//
// It was one number, 0.44, measured, not guessed. Against the live library
// (1,686 notes, EmbeddingGemma 300M Q8, query/document task prefixes) over
// eight in-library and eight out-of-library questions phrased the way a person
// actually types them — "what did I save about X?", not a bare "X":
//
//   in-library      best match  0.464 – 0.748     tenth  0.419 – 0.547
//   out-of-library  best match  0.324 – 0.439     tenth  0.300 – 0.404
//
// At 0.44 every in-library question kept at least 7 notes (median 15) and
// every out-of-library question kept none.
//
// That number went stale without anyone noticing. It was model-specific by
// construction (a different embedding model is a different scale) and measured
// on whole items, before they were cut into passages; then the model changed
// under it, and any pasted key can bring one nobody measured. So the library
// measures its own: questions it cannot have the answer to are asked of it, and
// whatever they score is noise by definition.
//
// The scaffolding matters, which is why the controls are phrased the way people
// type, and why 0.44 was not 0.40: measured against bare topic phrases the
// out-of-library band topped out at 0.389, but "what did I save about..." pulls
// a query toward the generic short-caption notes a library is full of, lifting
// the whole band by about 0.05. Calibrating on bare topics and shipping that
// number let six unrelated notes into a question about the Derg.
//
// The median, not the highest: a control question that happens to be in
// someone's library (a historian's, for the Derg) must not lift everyone's
// floor, and the median ignores any few of them.
//
// The search is given it with each question's vector (find/query.ts).
import * as ai from '../ai/index.ts'
import { countItems } from '../core/db/items.ts'
import { similarPassages } from '../core/db/search.ts'
import * as settings from '../core/db/settings.ts'

// Out-of-library questions, in several languages, since a library and its
// questions are in whatever languages the person saves in.
const CONTROL_QUESTIONS = [
  'what did I save about the 1974 Ethiopian revolution?',
  'what is the capital of Mongolia',
  'anything on the mating habits of deep-sea anglerfish?',
  'did I save something about medieval Icelandic law codes',
  'notes on the tax treatment of Liechtenstein trusts?',
  'what did I keep about the Byzantine succession crisis of 1081',
  'the thing about tungsten mining in Rwanda',
  'how do you repair a Soviet-era tractor gearbox',
  'what did I save about the orbital resonance of Neptune’s moons?',
  'anything about competitive bagpipe tuning',
  'qu’est-ce que j’ai enregistré sur la réforme agraire en Albanie ?',
  'des notes sur la géologie des îles Kerguelen',
  '¿qué guardé sobre la historia de la pesca de bacalao en Terranova?',
  '¿algo sobre las elecciones municipales de Paraguay en 1991?',
  'was habe ich über die Zollunion von 1834 gespeichert?',
  'etwas über die Bienenzucht in der Mongolei',
  'o que salvei sobre a arquitetura das fortalezas de Goa?',
  '1974年のエチオピア革命について何を保存した？',
  'что я сохранил о судоходстве на реке Лене?',
  'मैंने तिब्बती व्याकरण के बारे में क्या सहेजा था?',
]

// Above the noise by this much. Set by `pnpm eval:search --margin-sweep`: the
// smallest margin at which every no-answer question in the test set returns
// nothing while every answered one keeps its source.
//
// No margin from 0.00 to 0.08 did that, on 2026-12-24 (eval copy, 1,913 items,
// text-embedding-3-small; noise 0.263, the same re-embedded and within 0.002
// from either half of the controls). The no-answer questions left empty went
// 3, 4, 4, then 5 of 10 from 0.03 on, never more; finds held at 64 of 80 to
// 0.05, then fell. So 0.03, the row that decided it: floor 0.293, 5 of 10
// empty, 64 found, 52 cited. The five still answered ("a recipe for haggis",
// "how to replace a car clutch") come back at every floor up to 0.343, so a
// margin is not what will keep them out.
//
// So it was chosen by the fallback rule: the most no-answer questions left
// empty while losing the fewest found. It gave up 1 cited (52 against 53).
//
// The smallest, because that is the direction to err in. Too low and some noise
// reaches the prompt, where the empty-context instruction and the words' own
// filtering still produce the right answer, as observed with 0.44, whose margin
// over the out-of-library band was that thin (0.439 vs 0.44). Too high and a
// real question loses the evidence that would have answered it, which nothing
// downstream can recover.
export const MARGIN = 0.03

// A library that has grown this much since its floor is a different library.
const REMEASURE_AFTER = 200

// Each key's control vectors, kept so a remeasure costs nothing. The promise
// itself, so a measure that starts while one is embedding waits for it instead
// of paying again.
const controls = new Map<string, Promise<number[][]>>()

// Null when the floor was taken for another model, or not yet: meaning waits
// for one, as it waits for the library to be indexed.
export function floorFor(userId: string, key: string): number | null {
  const stored = settings.floor(userId)
  return stored?.key === key ? stored.floor : null
}

export function floorDue(userId: string, key: string): boolean {
  const stored = settings.floor(userId)
  return stored?.key !== key || countItems(userId) - stored.items >= REMEASURE_AFTER
}

export async function measureFloor(userId: string, key: string): Promise<number> {
  const items = countItems(userId)
  const scores = await controlScores(userId, key)
  // A library whose only item has no passages yet (a picture not yet described)
  // has nothing to score against. Stored, a floor from nothing would hold for
  // the next 200 items; not stored, the next item indexed measures again.
  if (!scores.length) throw new Error('no vectors to measure the floor against')
  const floor = median(scores) + MARGIN
  settings.saveFloor(userId, { floor, key, items })
  return floor
}

// Each control's best score, in the order of CONTROL_QUESTIONS. Exported with
// median for `pnpm eval:search --margin-sweep`, which sets MARGIN from the same
// noise the app measures and checks it holds across halves of the controls.
export async function controlScores(userId: string, key: string): Promise<number[]> {
  return (await controlVectors(key)).flatMap(vector =>
    similarPassages(userId, key, vector, { floor: -1, limit: 1 }).map(p => p.score),
  )
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length / 2
  return sorted.length % 2 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2
}

// Asked as queries with no title, as a person's question is (ai/embed-input.ts's
// embedInput).
function controlVectors(key: string): Promise<number[][]> {
  let vectors = controls.get(key)
  if (!vectors) {
    vectors = Promise.all(CONTROL_QUESTIONS.map(q => ai.embedText(q, { mode: 'query' })))
    // A failure is not kept: the next measure asks again.
    vectors.catch(() => controls.delete(key))
    controls.set(key, vectors)
  }
  return vectors
}
