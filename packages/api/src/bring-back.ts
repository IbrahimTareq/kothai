// "Worth another look": three old saves a week, and why each came back. The
// reason is written here once, for the web and the phone alike.
import type { Item } from './types.ts'

export interface BringBackPick {
  item: Item
  because: { id: string; title: string; createdAt: string } | null // the recent save it is like
}
export interface BringBack {
  week: string // its Monday
  picks: BringBackPick[]
}

// Named here, not by the phone's locale: React Native may have no Intl for it.
const MONTHS = 'January February March April May June July August September October November December'.split(' ')
const TITLE = 48

// Cut here and not by the screen, which would cut the date off the end.
function short(title: string): string {
  if (title.length <= TITLE) return title
  const cut = title.slice(0, TITLE)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), TITLE / 2)).trimEnd()}…`
}

export function whyNow(
  { item, because }: { item: { createdAt: string }; because: { title: string; createdAt: string } | null },
  now = Date.now(),
): string {
  if (!because) {
    const d = new Date(item.createdAt)
    return `Saved in ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
  }
  const d = new Date(because.createdAt)
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`
  return `Like “${short(because.title)}”, saved ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}${year}`
}
