// What a press of "Sort my saves" says of itself, written once for the web and
// the phone alike.
import type { SpaceSort } from './space-sort.ts'

// By hand: React Native may have no Intl for it.
const number = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ',')
const counted = (n: number, thing: string) => `${number(n)} ${thing}${n === 1 ? '' : 's'}`

export function sortLine({ state, done, total, left, spaces }: SpaceSort): string {
  if (state === 'running')
    return done ? `Sorting your saves… ${number(done)} of ${number(total)}` : 'Choosing your spaces…'
  if (state === 'failed') return 'Sorting stopped, so nothing was changed.'
  if (state === 'undone') return 'Put back as it was.'
  if (!total) return 'Everything is sorted already.'
  if (!spaces.length) return 'Nothing new fits your spaces.'
  const sorted = `Sorted ${counted(total - left, 'save')} into ${counted(spaces.length, 'space')}.`
  return left ? `${sorted} ${number(left)} didn’t clearly fit and ${left === 1 ? 'was' : 'were'} left alone.` : sorted
}

// Said for a day: the person may have left while it ran, and a sort from last
// month is not what they came for.
export const stillNews = ({ at }: Pick<SpaceSort, 'at'>, now = Date.now()): boolean =>
  now - Date.parse(at) < 24 * 3_600_000
