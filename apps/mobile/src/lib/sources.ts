import { citeTable, type Item, type SourcePassage } from '@kothai/api'

// The saves behind an answer: those it cites by [n], in the order it does, and
// the rest it only looked at. A number names a passage (citeTable), and a save
// can have several: it is listed once, under the first number read. One from
// before passages were cited numbers its saves instead.
export function splitSources<T extends { id: string } & Pick<Item, 'passages'>>(answer: string, sources: T[]) {
  const table = citeTable(sources)
  const cited = new Map<string, { n: number; item: T }>()
  for (const [, digits] of answer.matchAll(/\[(\d+)\]/g)) {
    const item = table.get(Number(digits))?.item
    if (item && !cited.has(item.id)) cited.set(item.id, { n: Number(digits), item })
  }
  return { cited: [...cited.values()], others: sources.filter(s => !cited.has(s.id)) }
}

// Text cut at its citations. An [n] that names nothing in `cites` stays as typed.
// The space before a number goes: it is raised against the word it follows.
export function splitCites(text: string, cites: ReadonlyMap<number, unknown>): (string | number)[] {
  const out: (string | number)[] = []
  let last = 0
  for (const m of text.matchAll(/\[(\d+)\]/g)) {
    const n = Number(m[1])
    if (!cites.has(n)) continue
    const before = text.slice(last, m.index).replace(/ $/, '')
    if (before) out.push(before)
    out.push(n)
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

// The best first, each under the shorter column, as the wall lays its own. By
// shape alone: a caption is about as tall under every card.
export function twoColumns<T extends Pick<Item, 'thumb' | 'thumbRatio'>>(items: T[]): [T[], T[]] {
  const columns: [T[], T[]] = [[], []]
  const tall = [0, 0]
  for (const item of items) {
    const at = tall[1] < tall[0] ? 1 : 0
    columns[at].push(item)
    tall[at] += (item.thumb ? 1 / (item.thumbRatio ?? 1) : 0.6) + 0.5
  }
  return columns
}

// React Native cannot raise text inside a line, so the digits are raised ones.
export const raised = (n: number) => String(n).replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])

// Where a citation's number goes: the item, at the passage it names. Its words
// go too: passage ids are given again once one is removed, and the item screen
// opens at the top when the id now names other words (citedPassage).
export function citeParams({ item, passage }: { item: { id: string }; passage: SourcePassage | null }) {
  return passage ? { id: item.id, passage: String(passage.id), words: passage.text } : { id: item.id }
}
