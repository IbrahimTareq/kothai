// Which tab a sideways swipe ends on: kept free of React so it is tested
// without a phone (test/mobile/pages.test.ts).
const FAR = 0.4 // of a page
const FAST = 1.2 // pages a second

// `at` and `speed` are in pages: 1.5 is halfway from the second to the third.
export function landOn(from: number, at: number, speed: number, last: number): number {
  'worklet'
  const moved = at - from
  const flicked = Math.abs(speed) > FAST
  // Pulled far, then flicked back: they changed their mind.
  const goes = flicked ? moved * speed > 0 : Math.abs(moved) > FAR
  return goes ? Math.min(last, Math.max(0, from + Math.sign(moved))) : from
}
