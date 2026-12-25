// Several cards at once: which are picked, and one change made to each.

/** A tap on one while picking. With the last one let go of, picking is over. */
export function toggle(picked: ReadonlySet<string> | null, id: string): ReadonlySet<string> | null {
  const next = new Set(picked)
  if (!next.delete(id)) next.add(id)
  return next.size ? next : null
}

const AT_ONCE = 4

/** Does it to each, a few at a time, and answers which it could not be done to: one
 * that fails must not stop the rest, nor be called done. */
export async function toEach(ids: string[], change: (id: string) => Promise<unknown>): Promise<string[]> {
  const failed: string[] = []
  const left = [...ids]
  const worker = async () => {
    for (let id = left.shift(); id !== undefined; id = left.shift())
      try {
        await change(id)
      } catch {
        failed.push(id)
      }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  return failed
}

export const saves = (n: number) => `${n.toLocaleString('en')} save${n === 1 ? '' : 's'}`
