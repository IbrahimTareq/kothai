// The cards of a declutter sitting and the requests their swipes make: kept
// free of React so it is tested without a phone (test/mobile/deck.test.ts).
import { ApiRequestError, type createClient, type Item, type Pile } from '@kothai/api'

export type Side = 'keep' | 'letGo'
export interface Deck {
  topic: string | null
  size: number
  cards: Item[] // the first is on top
  past: { item: Item; side: Side }[] // the whole sitting's, newest last
}

// How many of this pile are decided. They are always the newest of `past`,
// which is how one is told from a card of an earlier pile.
const decidedOf = (d: Deck) => d.size - d.cards.length
// The week's picks, without what was just decided: a save let go a moment ago
// is not worth another look.
export const undecided = <P extends { item: { id: string } }>(picks: P[], past: Deck['past']): P[] =>
  picks.filter(p => !past.some(d => d.item.id === p.item.id))

export const place = (d: Deck) => decidedOf(d) + 1

// A pile can be dealt before the server has heard of the last swipes: those
// cards would come round a second time.
export function deal(pile: Pile, past: Deck['past'] = []): Deck {
  const cards = pile.items.filter(i => !past.some(p => p.item.id === i.id))
  return { topic: pile.topic, size: cards.length, cards, past }
}

export function swipe(d: Deck, side: Side): Deck {
  const [item, ...cards] = d.cards
  return item ? { ...d, cards, past: [...d.past, { item, side }] } : d
}

export function undo(d: Deck): { deck: Deck; last: Deck['past'][number] | null } {
  const last = d.past.at(-1)
  return last ? { deck: failed(d, last.item.id), last } : { deck: d, last: null }
}

export function failed(d: Deck, id: string): Deck {
  const at = d.past.findIndex(p => p.item.id === id)
  if (at < 0) return d
  // One from an earlier pile joins this one, or the place would read "0 of 20".
  const joins = at < d.past.length - decidedOf(d)
  return {
    ...d,
    size: d.size + (joins ? 1 : 0),
    cards: [d.past[at].item, ...d.cards],
    past: d.past.filter((_, i) => i !== at),
  }
}

// An Undo that did not reach the server: its card is decided after all, and the
// newest, whatever was swiped since: "Press Undo" is said about this one.
function decidedStill(d: Deck, last: Deck['past'][number]): Deck {
  const back = failed(d, last.item.id)
  const cards = back.cards.filter(i => i.id !== last.item.id)
  return cards.length < back.cards.length ? { ...back, cards, past: [...back.past, last] } : d
}

export function drop(d: Deck, id: string): Deck {
  const at = d.past.findIndex(p => p.item.id === id)
  const here = at < 0 ? d.cards.some(i => i.id === id) : at >= d.past.length - decidedOf(d)
  return {
    ...d,
    size: d.size - (here ? 1 : 0),
    cards: d.cards.filter(i => i.id !== id),
    past: d.past.filter(p => p.item.id !== id),
  }
}

export const FAR = 0.35 // of the width
const FAST = 800 // points a second
// A card pulled right and put back fast ends a hair left of where it lay.
const NEAR = 0.05

export function sideOf(x: number, velocity: number, width: number): Side | null {
  'worklet'
  const flicked = x * velocity > 0 && Math.abs(velocity) > FAST && Math.abs(x) > width * NEAR
  if (Math.abs(x) <= width * FAR && !flicked) return null
  return x > 0 ? 'keep' : 'letGo'
}

export interface Sitting {
  deck: Deck
  // A pile is on its way.
  looking: boolean
  // Why the last one could not be had. Without it, no cards means none are left.
  trouble: string
}
export const START: Sitting = { deck: { topic: null, size: 0, cards: [], past: [] }, looking: true, trouble: '' }

type Server = Pick<ReturnType<typeof createClient>, 'nextPile' | 'declutter' | 'undoDeclutter'>
type Decision = Parameters<Server['undoDeclutter']>[0]

// Neither phone's fetch gives up by itself, and one request that is never
// answered would hold up every swipe behind it. Given up, it is also stopped:
// a "let go" that arrived late undid the Undo sent after it.
const PATIENCE_MS = 15_000
class Late extends Error {}
function inTime<T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      fail(new Late())
      stop.abort()
    }, PATIENCE_MS)
  })
  return Promise.race([ask(stop.signal), late]).finally(() => clearTimeout(timer))
}
// Never the error's own words but Kothai's: each phone puts a lost connection
// its own way, "fetch failed: java.net.ConnectException …".
const reason = (e: unknown) =>
  e instanceof Late
    ? 'The server took too long'
    : e instanceof ApiRequestError && e.code !== 'network'
      ? e.message
      : "Can't reach Kothai"
// Only an answer that says no says that nothing was done.
const refused = (e: unknown) => e instanceof ApiRequestError && e.status >= 400 && e.status < 500

const together = (all: Iterable<Decision | undefined>): Decision => {
  const some = [...all].filter(d => d !== undefined)
  return { keep: some.flatMap(d => d.keep), letGo: some.flatMap(d => d.letGo) }
}
const none = (d: Decision) => !d.keep.length && !d.letGo.length

// `lost`: a save that is not where its card is, or may not be. Said before
// anything else, as a card that came back can be seen.
interface Words {
  text: string
  lost?: boolean
}
interface Job {
  run: () => Promise<void>
  // Puts the cards right and answers what to say, if anything.
  failed: (e: unknown) => Words | undefined
  // Runs after that, still ahead of the job behind.
  after?: (e: unknown) => Promise<void>
}

export function sitting(server: Server, say: (message: string) => void, show: (now: Sitting) => void) {
  let now = START
  const put = (next: Partial<Sitting>) => {
    now = { ...now, ...next }
    show(now)
  }

  // Everything asked of the server, one at a time and in order: an Undo that
  // overtook its swipe would find nothing to take back.
  let jobs: Job[] = []
  let working: Promise<void> | null = null
  const queue = (job: Job) => {
    jobs.push(job)
    working ??= work().finally(() => {
      working = null
    })
  }
  async function work() {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      try {
        await job.run()
      } catch (e) {
        // The ones behind a silent request would each wait as long: they fail
        // with it, the newest first, as if undone, and one message does for all.
        const lost = e instanceof Late ? jobs.reverse() : []
        if (lost.length) jobs = []
        const words = [...lost, job].map(j => j.failed(e)).filter(w => w !== undefined)
        const most = words.filter(w => w.lost).at(-1) ?? words.at(-1)
        if (most) say(most.text)
        await job.after?.(e)
      }
    }
  }

  // The newest request for a pile: a card put back meanwhile, or leaving, makes
  // its answer count for nothing.
  let asked = 0
  let after: string | null | undefined
  let left = false
  // The leaving of the sitting before this one.
  let before = Promise.resolve()
  // What the server holds of each save decided here, which is what Undo sends.
  const held = new Map<string, Decision>()
  // What was asked of it and never answered: it may have been done. Until it is
  // taken back, a card shown as undecided can have its save in the trash.
  const unsure = new Map<string, Decision>()
  // The newest action on each save. Only that one may move its card.
  const newest = new Map<string, object>()
  // Deleted from their own screen. A pile already on its way may still have them.
  const gone = new Set<string>()

  async function takeBack(id: string) {
    const all = together([held.get(id), unsure.get(id)])
    if (none(all)) return
    await inTime(signal => server.undoDeclutter(all, signal))
    held.delete(id)
    unsure.delete(id)
  }

  function look(topic: string | null | undefined, again = true) {
    if (left) return
    const mine = ++asked
    after = topic
    put({ looking: true, trouble: '' })
    queue({
      run: async () => {
        if (mine !== asked) return
        const { pile } = await inTime(signal => server.nextPile(topic, signal))
        if (mine !== asked) return
        if (now.deck.cards.length && (!pile || pile.topic === topic)) {
          put({ looking: false })
          return say('No other topic left')
        }
        const deck = pile && deal({ ...pile, items: pile.items.filter(i => !gone.has(i.id)) }, now.deck.past)
        if (deck?.cards.length) return put({ deck, looking: false })
        // Nothing in it but what is on its way to being decided: asked once
        // more, behind that. Only once, or it could go round for ever.
        if (pile && again) return look(pile.topic, false)
        put({ looking: false })
      },
      failed: e => {
        if (mine !== asked) return
        put({ looking: false, trouble: reason(e) })
        if (now.deck.cards.length) return { text: `Couldn't load another topic. ${reason(e)}` }
      },
    })
  }
  const lookIfSpent = () => {
    if (!now.deck.cards.length && !now.looking) look(now.deck.topic)
  }
  // Puts a card on top, where a pile on its way must not cover it.
  const bringBack = (deck: Deck) => {
    asked++
    put({ deck, looking: false, trouble: '' })
  }

  // The card goes where the server has its save, not simply back on top: after
  // an Undo that failed, a card left there looked safe while its save was in
  // the trash.
  function notDone(action: Deck['past'][number], words: () => Words) {
    const { id } = action.item
    if (newest.get(id) !== action || gone.has(id)) return
    if (held.has(id)) {
      put({ deck: decidedStill(now.deck, action) })
      lookIfSpent()
    } else bringBack(failed(now.deck, id))
    return words()
  }

  const heldAs = (id: string): Side | undefined => {
    const was = held.get(id)
    return was && (was.letGo.includes(id) ? 'letGo' : 'keep')
  }
  // Said over the next card, so never "this one". Each notice takes the place of
  // the one before: it speaks for every card at the end of `past` that is not
  // where it says, and stops at the first that is, or "the last 2" would not be.
  function mayStillBe(side: Side): Words {
    const before = now.deck.past.slice(0, -1)
    const n = before.length - before.findLastIndex(p => p.side === side || heldAs(p.item.id) !== side)
    const where = side === 'letGo' ? 'let go' : 'kept'
    return {
      text:
        n === 1
          ? `The last one may still be ${where}. Press Undo to bring it back.`
          : `The last ${n} may still be ${where}. Press Undo to bring them back.`,
      lost: true,
    }
  }

  return {
    // `last` is the leave() of the sitting before: dealt sooner, a pile held
    // cards whose swipes were still on their way.
    start(last = Promise.resolve()) {
      left = false
      before = last
      last.then(() => look(undefined))
    },
    // Resolves once everything swiped has been sent, and every lost answer that
    // can be has been taken back.
    async leave() {
      left = true
      asked++
      await before
      await working
      const all = together(unsure.values())
      if (none(all)) return
      try {
        await inTime(signal => server.undoDeclutter(all, signal))
        unsure.clear()
      } catch {
        const n = all.letGo.length
        if (n)
          say(
            `${n === 1 ? 'A save' : `${n} saves`} that came back may be in the trash. Restore ${n === 1 ? 'it' : 'them'} in Settings`,
          )
      }
    },
    another: () => look(now.deck.cards.length ? now.deck.topic : after),
    drop(id: string) {
      gone.add(id)
      // Deleted on purpose: taking back its swipe would restore it.
      unsure.delete(id)
      put({ deck: drop(now.deck, id) })
      lookIfSpent()
    },
    // Names its card and answers whether it was decided: one that failed can
    // land on top of the card under the finger, and would be swiped in its place.
    swipe(side: Side, id: string) {
      const [item] = now.deck.cards
      if (item?.id !== id) return false
      const action = { item, side }
      newest.set(id, action)
      put({ deck: swipe(now.deck, side) })
      let sent = false
      const ask: Decision = side === 'keep' ? { keep: [id], letGo: [] } : { keep: [], letGo: [id] }
      queue({
        run: async () => {
          // First what an earlier swipe of it left on the server: a save kept
          // there is not let go of.
          await takeBack(id)
          unsure.set(id, ask)
          sent = true
          let answer: Awaited<ReturnType<Server['declutter']>>
          try {
            answer = await inTime(signal => server.declutter(ask, signal))
          } catch (e) {
            if (refused(e)) unsure.delete(id)
            throw e
          }
          unsure.delete(id)
          if (answer.kept.includes(id) || answer.letGo.includes(id))
            held.set(id, { keep: answer.kept, letGo: answer.letGo })
          else say(side === 'keep' ? 'That save is gone' : 'Still in your library: it changed since')
        },
        failed: e => {
          // Still held: the Undo before it did not get through either.
          const still = heldAs(id)
          return notDone(action, () => (still ? mayStillBe(still) : { text: `Not saved. ${reason(e)}` }))
        },
        // Failing, it stays in `unsure` for Undo, the next swipe or leaving.
        after: async e => {
          if (!sent || !unsure.has(id)) return
          await takeBack(id).catch(() => {})
          // Stopped, it can still arrive after this: leaving takes it back again.
          if (e instanceof Late && !gone.has(id)) unsure.set(id, ask)
        },
      })
      lookIfSpent()
      return true
    },
    // One let go of earlier, from the end of its pile: not onto the deck, which
    // has moved on, but back to the library.
    restore(id: string) {
      const action = now.deck.past.find(p => p.item.id === id)
      if (!action) return
      newest.set(id, {})
      put({ deck: drop(now.deck, id) })
      queue({
        run: () => takeBack(id),
        failed: e => {
          put({ deck: { ...now.deck, past: [action, ...now.deck.past] } })
          return { text: `Not brought back. ${reason(e)}`, lost: true }
        },
      })
    },
    undo() {
      const { deck, last } = undo(now.deck)
      if (!last) return
      const { id } = last.item
      const action = { ...last }
      newest.set(id, action)
      bringBack(deck)
      let sent = false
      queue({
        run: () => {
          sent = true
          return takeBack(id)
        },
        failed: e =>
          notDone(action, () =>
            held.has(id) && sent && !refused(e)
              ? { text: 'That may not have been undone. Press Undo to try again', lost: true }
              : { text: `${held.has(id) ? 'Not undone' : 'Not saved'}. ${reason(e)}` },
          ),
      })
    },
  }
}
