// Judging a search run: did the right item come back, and does the passage
// search ranked best of those Ask showed hold the answer. Pure, so it is tested
// without a library.
import { citeTable } from '@kothai/api'
import type { Item } from '@kothai/api'

export interface Question {
  id: string
  q: string
  lang: string
  expect: string[] // item ids, any of which will do; none when the library has no answer
  answer: string // a short span copied from the item
  source: 'drafted' | 'ibrahim' | 'none'
  cross?: boolean // asked in another language than the item's
  kind?: string
}

export interface Ranked {
  itemId: string
  passages: { id: number; text: string }[] // passages[0] is the one search ranked best
}

// What Ask showed the answer model (find/ask.ts), each item's passages back in
// the order search ranked them. Ask shows them in reading order, and judged in
// that order a long article was judged by its opening, not by what was found.
export function bestFirst(
  hits: { itemId: string; passages: { id: number }[] }[],
  shown: { item: { id: string }; passages: { id: number; text: string }[] }[],
): Ranked[] {
  const texts = new Map(shown.flatMap(f => f.passages.map(p => [p.id, p.text] as const)))
  return shown.map(({ item }) => ({
    itemId: item.id,
    passages: hits
      .filter(h => h.itemId === item.id)
      .flatMap(h => h.passages)
      .flatMap(({ id }) => {
        const text = texts.get(id)
        return text === undefined ? [] : [{ id, text }]
      }),
  }))
}

export interface Verdict {
  id: string
  found: boolean
  cited: boolean | null // null when there is no answer to look for
  rank: number | null // of the first expected item, also when below the top
  got: string[] // the items in the top, best first, to read a failure by
}

export const normalise = (s: string): string => s.toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim()

export function judge(q: Question, ranked: Ranked[], top = 5): Verdict {
  const got = ranked.slice(0, top).map(r => r.itemId)
  // A question with no answer passes only when nothing at all comes back.
  if (!q.expect.length) return { id: q.id, found: !ranked.length, cited: null, rank: null, got }

  const at = ranked.findIndex(r => q.expect.includes(r.itemId))
  const rank = at === -1 ? null : at + 1
  const found = rank !== null && rank <= top
  const answer = normalise(q.answer)
  const opened = found ? ranked[at].passages[0]?.text : undefined
  // An empty answer is in every text, so there is nothing to judge.
  const cited = answer ? normalise(opened ?? '').includes(answer) : null
  return { id: q.id, found, cited, rank, got }
}

function failure(v: Verdict, q: Question): string {
  const came = v.got.join(', ') || 'nothing'
  let what = `expected nothing, got ${came}`
  if (q.expect.length && v.found) what = `found at rank ${v.rank}, but the opened passage lacks "${q.answer}"`
  else if (q.expect.length)
    what = `expected ${q.expect.join(' or ')}, got ${came}${v.rank ? ` (it was rank ${v.rank})` : ''}`
  return `  ${v.id} [${q.source}] ${q.q}\n    ${what}`
}

export function report(verdicts: Verdict[], questions: Question[]): string {
  const byId = new Map(questions.map(q => [q.id, q]))
  const all = verdicts.map(v => ({ v, q: byId.get(v.id)! }))
  const groups = new Map<string, typeof all>([['all', all]])
  const put = (name: string, one: (typeof all)[number]) => groups.set(name, [...(groups.get(name) ?? []), one])
  for (const one of all) put(`source: ${one.q.source}`, one)
  for (const one of all) if (one.q.cross) put('cross', one)
  for (const one of all) if (one.q.kind) put(`kind: ${one.q.kind}`, one)

  const row = (name: string, found: string, cited: string) => `${name.padEnd(24)}${found.padEnd(10)}${cited}`.trimEnd()
  const table = [...groups].map(([name, rows]) => {
    const judged = rows.filter(r => r.v.cited !== null)
    return row(
      name,
      `${rows.filter(r => r.v.found).length}/${rows.length}`,
      judged.length ? `${judged.filter(r => r.v.cited).length}/${judged.length}` : '-',
    )
  })
  const failed = all.filter(({ v }) => !v.found || v.cited === false)
  return [
    row('', 'found', 'cited'),
    ...table,
    '',
    failed.length ? `Failures (${failed.length}):` : 'No failures.',
    ...failed.map(({ v, q }) => failure(v, q)),
  ].join('\n')
}

// One margin of `--margin-sweep`: how many no-answer questions came back empty,
// and how many answerable ones were found in the top and cited.
export interface SweepRow {
  margin: number
  none: number
  found: number
  cited: number
}

// The smallest margin that leaves every no-answer question empty and loses no
// find; the smallest, because a margin too high costs answers nothing
// downstream can recover (find/floor.ts). When none does, the one that empties
// the most and, of those, loses the fewest finds, marked not clean so the run
// says so.
export function chooseMargin(rows: SweepRow[], noAnswer: number): { margin: number; clean: boolean } {
  const most = Math.max(...rows.map(r => r.found))
  const clean = rows.find(r => r.none === noAnswer && r.found === most)
  if (clean) return { margin: clean.margin, clean: true }
  const best = [...rows].sort((a, b) => b.none - a.none || b.found - a.found || a.margin - b.margin)[0]
  return { margin: best.margin, clean: false }
}

// Whether an answer cites a passage holding the answer, by the numbers its
// sources carry as the app opens them (citeTable). A number the table lacks
// opens nothing, so it cites nothing.
export function citesAnswer(text: string, sources: Item[], answer: string): { numbers: number[]; cited: boolean } {
  const table = citeTable(sources)
  const numbers = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])))]
  const wanted = normalise(answer)
  const cited = numbers.some(n => normalise(table.get(n)?.passage?.text ?? '').includes(wanted))
  return { numbers, cited }
}

// Whether a transcript's paragraph is what was heard around its time: of its
// first six words, four among the recording's, in their order. Two runs of
// a speech model never agree on every word, so not all six.
export function heardIn(paragraph: string, heard: string): boolean {
  const wordsOf = (s: string): string[] => normalise(s).match(/[\p{L}\p{N}]+/gu) ?? []
  const wanted = wordsOf(paragraph).slice(0, 6)
  let left = wordsOf(heard)
  let found = 0
  for (const word of wanted) {
    const at = left.indexOf(word)
    if (at === -1) continue
    left = left.slice(at + 1)
    found++
  }
  return found >= Math.min(4, wanted.length)
}
