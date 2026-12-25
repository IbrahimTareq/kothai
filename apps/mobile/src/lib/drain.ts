// How a big import is going, from the one number the server gives: how many saves
// are still to be read. The web reckons the same way (apps/web/data/pager.ts).

/** Since when, how many there have been to get through (more join it, and do not
 * start it again), and how many are left. */
export interface Drain {
  since: number
  all: number
  left: number
}

export function drainOf(was: Drain | null, left: number, now: number): Drain | null {
  if (!was?.left) return left ? { since: now, all: left, left } : null
  return { ...was, all: was.all + Math.max(0, left - was.left), left }
}

/** One worth a line of its own. A few saves have their own cards to watch. */
export const isBig = (d: Drain | null): d is Drain => !!d && d.all >= 20

/** 0 to 1. */
export const share = (d: Drain) => (d.all - d.left) / d.all

const many = (n: number) => `${n.toLocaleString('en')} save${n === 1 ? '' : 's'}`

export function drainWords(d: Drain, now: number): { title: string; detail: string } {
  if (!d.left) return { title: `All ${many(d.all)} read`, detail: 'Ready to search and ask about' }
  const done = d.all - d.left
  const spent = now - d.since
  const title = `Reading ${many(d.left)}`
  // Too little to go on: a guess from the first few was out by hours.
  if (spent < 60_000 || done < 5) return { title, detail: 'You can keep using Kothai meanwhile' }
  return { title, detail: timeLeft((d.left * spent) / done) }
}

// Rounded to what a rate over the last few minutes can honestly claim.
function timeLeft(ms: number): string {
  const minutes = ms / 60_000
  if (minutes < 1) return 'Under a minute left'
  const five = Math.max(5, Math.round(minutes / 5) * 5)
  if (five < 60) return `About ${five} min left`
  const hours = Math.round(minutes / 30) / 2
  return `About ${hours} hour${hours === 1 ? '' : 's'} left`
}
