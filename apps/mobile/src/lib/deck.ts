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

// An Undo that did not reach the server: its card is decided after all.
function decidedStill(d: Deck, last: Deck['past'][number]): Deck {
  const cards = d.cards.filter(i => i.id !== last.item.id)
  return cards.length < d.cards.length ? { ...d, cards, past: [...d.past, last] } : d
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

const FAR = 0.35 // of the width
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
// answered would hold up every swipe behind it.
const PATIENCE_MS = 15_000
function inTime<T>(answer: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error('The server took too long')), PATIENCE_MS)
  })
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}
// Each phone words a lost connection its own way, "fetch failed: …" and worse.
const reason = (e: unknown) =>
  e instanceof ApiRequestError && !e.status ? "Can't reach Kothai" : e instanceof Error ? e.message : ''

export function sitting(server: Server, say: (message: string) => void, show: (now: Sitting) => void) {
  let now = START
  const put = (next: Partial<Sitting>) => {
    now = { ...now, ...next }
    show(now)
  }

  // Everything asked of the server, one at a time and in order: an Undo that
  // overtook its swipe would find nothing to take back. No job rejects.
  let line = Promise.resolve()
  const queue = (job: () => Promise<void>) => {
    line = line.then(job)
  }

  // The newest request for a pile: a card put back meanwhile, or leaving, makes
  // its answer count for nothing.
  let asked = 0
  let after: string | null | undefined
  let left = false
  // What the server holds of each save decided here, which is what Undo sends.
  const held = new Map<string, Decision>()
  // The newest action on each save. Only that one may move its card.
  const newest = new Map<string, object>()
  // Deleted from their own screen. A pile already on its way may still have them.
  const gone = new Set<string>()

  function look(topic: string | null | undefined, again = true) {
    if (left) return
    const mine = ++asked
    after = topic
    put({ looking: true, trouble: '' })
    queue(async () => {
      if (mine !== asked) return
      try {
        const { pile } = await inTime(server.nextPile(topic))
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
      } catch (e) {
        if (mine !== asked) return
        put({ looking: false, trouble: reason(e) })
        if (now.deck.cards.length) say(`Couldn't load another topic. ${reason(e)}`)
      }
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
  function notDone(action: Deck['past'][number], words: string) {
    const { id } = action.item
    if (newest.get(id) !== action || gone.has(id)) return
    if (held.has(id)) {
      put({ deck: decidedStill(now.deck, action) })
      lookIfSpent()
    } else bringBack(failed(now.deck, id))
    say(words)
  }

  return {
    start() {
      left = false
      look(undefined)
    },
    // Resolves once everything swiped has been sent.
    leave() {
      left = true
      asked++
      return line
    },
    another: () => look(now.deck.cards.length ? now.deck.topic : after),
    drop(id: string) {
      gone.add(id)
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
      queue(async () => {
        try {
          const answer = await inTime(
            server.declutter(side === 'keep' ? { keep: [id], letGo: [] } : { keep: [], letGo: [id] }),
          )
          if (answer.kept.includes(id) || answer.letGo.includes(id))
            held.set(id, { keep: answer.kept, letGo: answer.letGo })
          else say(side === 'keep' ? 'That save is gone' : 'Still in your library: it changed since')
        } catch (e) {
          notDone(action, `Not saved. ${reason(e)}`)
        }
      })
      lookIfSpent()
      return true
    },
    undo() {
      const { deck, last } = undo(now.deck)
      if (!last) return
      const { id } = last.item
      const action = { ...last }
      newest.set(id, action)
      bringBack(deck)
      queue(async () => {
        const was = held.get(id)
        if (!was) return
        try {
          await inTime(server.undoDeclutter(was))
          held.delete(id)
        } catch (e) {
          notDone(action, `Not undone. ${reason(e)}`)
        }
      })
    },
  }
}
