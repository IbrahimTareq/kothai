// The saves behind an answer: those it cites by [n], in the order it does, and
// the rest it only looked at.
export function splitSources<T extends { id: string }>(answer: string, sources: T[]) {
  const cited = new Map<string, { n: number; item: T }>()
  for (const [, digits] of answer.matchAll(/\[(\d+)\]/g)) {
    const item = sources[Number(digits) - 1]
    if (item && !cited.has(item.id)) cited.set(item.id, { n: Number(digits), item })
  }
  return { cited: [...cited.values()], others: sources.filter(s => !cited.has(s.id)) }
}

// Text cut at its citations. An [n] with no source behind it stays as typed.
export function splitCites(text: string, sources: number): (string | number)[] {
  const out: (string | number)[] = []
  let last = 0
  for (const m of text.matchAll(/\[(\d+)\]/g)) {
    const n = Number(m[1])
    if (n < 1 || n > sources) continue
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(n)
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}
