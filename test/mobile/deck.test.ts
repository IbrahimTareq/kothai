import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { ApiRequestError, type Item, type Pile } from '@kothai/api'
import {
  undecided,
  deal,
  drop,
  failed,
  place,
  sideOf,
  sitting,
  swipe,
  undo,
  type Deck,
  type Side,
  type Sitting,
} from '../../apps/mobile/src/lib/deck.ts'

const pile = (topic: string | null, ids: string): Pile => ({
  topic,
  total: 48,
  items: [...ids].map(id => ({ id, title: id }) as Item),
})
const cards = (d: Deck) => d.cards.map(i => i.id).join('')
const past = (d: Deck) => d.past.map(p => `${p.item.id}:${p.side}`).join(' ')

test('a swipe moves the top card to the past, with its side', () => {
  const d = swipe(swipe(deal(pile('Food', 'abc')), 'keep'), 'letGo')
  assert.equal(cards(d), 'c')
  assert.equal(past(d), 'a:keep b:letGo')
  assert.deepEqual(swipe(deal(pile('Food', '')), 'keep').past, [])
})

test('undo goes back card by card to the start of the sitting, across a deal', () => {
  const food = swipe(swipe(deal(pile('Food', 'ab')), 'keep'), 'letGo')
  let d = swipe(deal(pile('Travel', 'xy'), food.past), 'keep')
  const back: string[] = []
  for (;;) {
    const { deck, last } = undo(d)
    if (!last) break
    back.push(`${last.item.id}:${last.side}`)
    d = deck
  }
  assert.deepEqual(back, ['x:keep', 'b:letGo', 'a:keep'])
  assert.equal(cards(d), 'abxy')
})

test('a swipe that failed brings its card to the top, whatever was swiped after it', () => {
  const d = failed(swipe(swipe(deal(pile('Food', 'abc')), 'keep'), 'letGo'), 'a')
  assert.equal(cards(d), 'ac')
  assert.equal(past(d), 'b:letGo')
  assert.equal(failed(d, 'nobody'), d)
})

test('the place counts the cards of this pile, the top one included', () => {
  const at = (d: Deck) => `${place(d)} of ${d.size}`
  let d = deal(pile('Food', 'ab'))
  assert.equal(at(d), '1 of 2')
  d = swipe(d, 'keep')
  assert.equal(at(d), '2 of 2')
  assert.equal(at(undo(d).deck), '1 of 2')
  // A card of the last pile joins this one, once.
  d = deal(pile('Travel', 'xy'), swipe(d, 'keep').past)
  d = undo(d).deck
  assert.equal(at(d), '1 of 3')
  d = swipe(d, 'letGo')
  assert.equal(at(d), '2 of 3')
  assert.equal(at(undo(d).deck), '1 of 3')
  assert.equal(at(failed(d, 'b')), '1 of 3')
  assert.equal(at(failed(d, 'a')), '2 of 4')
})

test('a deleted save leaves the deck and the past, and older swipes can still be undone', () => {
  const d = drop(swipe(swipe(deal(pile('Food', 'abcd')), 'keep'), 'letGo'), 'c')
  assert.equal(cards(d), 'd')
  assert.equal(`${place(d)} of ${d.size}`, '3 of 3')
  const e = drop(d, 'b')
  assert.equal(`${place(e)} of ${e.size}`, '2 of 2')
  assert.equal(undo(e).last?.item.id, 'a')
})

test('a pile dealt before a swipe was sent does not bring its card round again', () => {
  const d = deal(pile('Food', 'abc'), swipe(deal(pile('Food', 'ab')), 'keep').past)
  assert.equal(cards(d), 'bc')
  assert.equal(d.size, 2)
})

test('a swipe decides past 35% of the width, or when fast the same way', () => {
  assert.equal(sideOf(140, 0, 390), 'keep')
  assert.equal(sideOf(-140, 0, 390), 'letGo')
  assert.equal(sideOf(100, 0, 390), null)
  assert.equal(sideOf(40, 900, 390), 'keep')
  assert.equal(sideOf(-40, -900, 390), 'letGo')
  assert.equal(sideOf(100, -900, 390), null)
  // Pulled right, then quickly back to where it was: that is no flick to the left.
  assert.equal(sideOf(-8, -2000, 390), null)
})

// Ends the sittings a test left waiting for an answer: each held the file open
// until its request was given up, 15 seconds for one and 30 for two.
const endings: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const end of endings.splice(0)) await end()
})

// A server whose every answer waits to be given, and what was asked of it.
function phone() {
  const sent: string[] = []
  const waiting: { answer: (v: unknown) => void; fail: (e: Error) => void }[] = []
  const call =
    (name: string) =>
    (arg?: unknown): Promise<never> => {
      sent.push(`${name} ${JSON.stringify(arg)}`)
      return new Promise((answer, fail) => waiting.push({ answer: answer as (v: unknown) => void, fail }))
    }
  const said: string[] = []
  let now!: Sitting
  const s = sitting(
    { nextPile: call('pile'), declutter: call('decide'), undoDeclutter: call('undo') },
    m => said.push(m),
    next => {
      now = next
    },
  )
  const settle = () => new Promise(r => setImmediate(r))
  endings.push(async () => {
    let over = false
    s.leave().then(() => {
      over = true
    })
    while (!over) {
      waiting.shift()?.fail(new ApiRequestError(429, 'rate_limited', 'The test is over'))
      await settle()
    }
  })
  return {
    s,
    sent,
    said,
    now: () => now,
    top: () => cards(now.deck),
    swipe: (side: Side) => s.swipe(side, now.deck.cards[0].id),
    answer: async (v: unknown) => {
      await settle()
      waiting.shift()?.answer(v)
      await settle()
    },
    // A refusal, which leaves the server as it was. What a lost answer leaves is below.
    fail: async (e: Error = new ApiRequestError(429, 'rate_limited', 'No connection')) => {
      await settle()
      waiting.shift()?.fail(e)
      await settle()
    },
    settle,
  }
}
async function dealt(ids = 'abc') {
  const p = phone()
  p.s.start()
  await p.answer({ pile: pile('Food', ids) })
  p.sent.length = 0
  return p
}
const kept = (id: string) => ({ kept: [id], letGo: [] })
const gone = (id: string) => ({ kept: [], letGo: [id] })

test('the card goes at once, and its request goes in order, one at a time', async () => {
  const p = await dealt()
  p.swipe('keep')
  p.swipe('letGo')
  assert.equal(p.top(), 'c')
  await p.settle()
  assert.deepEqual(p.sent, ['decide {"keep":["a"],"letGo":[]}'])
  await p.answer(kept('a'))
  assert.deepEqual(p.sent.slice(1), ['decide {"keep":[],"letGo":["b"]}'])
})

test('a swipe of a card another has just landed on decides neither', async () => {
  const p = await dealt()
  p.swipe('letGo')
  await p.fail()
  assert.equal(p.s.swipe('letGo', 'b'), false)
  assert.equal(p.top(), 'abc')
  assert.equal(p.sent.length, 1)
  assert.equal(p.s.swipe('letGo', 'a'), true)
})

test('an undo waits for its swipe, and sends what the swipe was answered', async () => {
  const p = await dealt()
  p.swipe('letGo')
  p.s.undo()
  assert.equal(p.top(), 'abc')
  await p.settle()
  assert.equal(p.sent.length, 1)
  await p.answer(gone('a'))
  assert.equal(p.sent[1], 'undo {"keep":[],"letGo":["a"]}')
})

test('a failed swipe returns its card and says so, and what waited behind it still goes', async () => {
  const p = await dealt()
  p.swipe('letGo')
  p.swipe('keep')
  await p.fail()
  assert.equal(p.top(), 'ac')
  assert.deepEqual(p.said, ['Not saved. No connection'])
  assert.equal(p.sent[1], 'decide {"keep":["b"],"letGo":[]}')
})

test('a server out of reach is said in the words the app uses for it', async () => {
  const p = await dealt()
  p.swipe('keep')
  await p.fail(new ApiRequestError(0, 'network', 'fetch failed: The network connection was lost.'))
  assert.deepEqual(p.said, ["Not saved. Can't reach Kothai"])
})

test('a failed swipe already undone and made again leaves the newer one alone', async () => {
  const p = await dealt()
  p.swipe('letGo')
  p.s.undo()
  p.swipe('keep')
  await p.fail()
  assert.equal(p.top(), 'bc')
  assert.deepEqual(p.said, [])
  // Nothing to take back, so the undo sent nothing.
  assert.equal(p.sent[1], 'decide {"keep":["a"],"letGo":[]}')
})

test('a failed undo takes the card off the top again, and can be pressed again', async () => {
  const p = await dealt()
  p.swipe('letGo')
  await p.answer(gone('a'))
  p.s.undo()
  await p.fail()
  assert.equal(p.top(), 'bc')
  assert.deepEqual(p.said, ['Not undone. No connection'])
  p.s.undo()
  assert.equal(p.top(), 'abc')
  await p.answer({ ok: true })
  assert.deepEqual(p.sent.slice(1), ['undo {"keep":[],"letGo":["a"]}', 'undo {"keep":[],"letGo":["a"]}'])
})

test('after an undo and a new swipe both fail, the card is not shown as if it were back', async () => {
  const p = await dealt()
  p.swipe('letGo')
  await p.answer(gone('a'))
  p.s.undo()
  p.swipe('keep')
  await p.fail()
  await p.fail()
  assert.equal(p.top(), 'bc')
  assert.deepEqual(p.said, ['The last one may still be let go. Press Undo to bring it back.'])
  p.s.undo()
  await p.settle()
  assert.equal(p.sent.at(-1), 'undo {"keep":[],"letGo":["a"]}')
})

test('a save the server did not let go is said to stay, and is not asked for again', async () => {
  const p = await dealt()
  p.swipe('letGo')
  await p.answer({ kept: [], letGo: [] })
  assert.deepEqual(p.said, ['Still in your library: it changed since'])
  assert.equal(p.top(), 'bc')
  assert.equal(p.sent.length, 1)
})

test('the last card asks for the next pile, once its own request has gone', async () => {
  const p = await dealt('a')
  p.swipe('keep')
  assert.equal(p.now().looking, true)
  await p.answer(kept('a'))
  assert.equal(p.sent[1], 'pile "Food"')
  await p.answer({ pile: pile(null, 'xy') })
  assert.equal(p.top(), 'xy')
  assert.equal(p.now().looking, false)
})

test('an undo while the next pile is on its way keeps the card on top', async () => {
  const p = await dealt('a')
  p.swipe('keep')
  await p.answer(kept('a'))
  p.s.undo()
  await p.answer({ pile: pile('Travel', 'xy') })
  assert.equal(p.top(), 'a')
  assert.equal(p.now().deck.topic, 'Food')
  assert.equal(p.now().looking, false)
})

test('a last card that failed is not covered by the next pile', async () => {
  const p = await dealt('a')
  p.swipe('keep')
  await p.fail()
  assert.equal(p.top(), 'a')
  assert.equal(p.now().looking, false)
  assert.equal(p.sent.length, 1)
})

test('nothing left is only said when the server says so', async () => {
  const p = await dealt('a')
  p.swipe('keep')
  await p.answer(kept('a'))
  await p.fail()
  assert.deepEqual([p.now().looking, p.now().trouble], [false, 'No connection'])
  p.s.another()
  assert.deepEqual([p.now().looking, p.now().trouble], [true, ''])
  await p.answer({ pile: null })
  assert.deepEqual([p.now().looking, p.now().trouble], [false, ''])
  p.s.undo()
  assert.equal(p.top(), 'a')
  assert.equal(place(p.now().deck), 1)
})

test('another topic replaces the pile, keeps the past, and is left out when it fails', async () => {
  const p = await dealt()
  p.swipe('keep')
  await p.answer(kept('a'))
  p.s.another()
  await p.fail()
  assert.equal(p.top(), 'bc')
  assert.deepEqual(p.said, ["Couldn't load another topic. No connection"])
  p.s.another()
  await p.answer({ pile: pile('Travel', 'xy') })
  assert.equal(p.top(), 'xy')
  p.s.undo()
  assert.equal(p.top(), 'axy')
})

test('with no other topic the pile stays as it is, and that is said', async () => {
  const p = await dealt()
  p.swipe('keep')
  await p.answer(kept('a'))
  p.s.another()
  await p.answer({ pile: pile('Food', 'bcd') })
  assert.equal(p.top(), 'bc')
  assert.deepEqual(p.said, ['No other topic left'])
})

test('a pile of nothing but cards just swiped is asked for again behind them', async () => {
  const p = await dealt('ab')
  p.s.another()
  p.swipe('keep')
  p.swipe('letGo')
  await p.answer({ pile: pile('Food', 'ab') })
  assert.equal(p.now().looking, true)
  await p.answer(kept('a'))
  await p.answer(gone('b'))
  assert.equal(p.sent.at(-1), 'pile "Food"')
  await p.answer({ pile: null })
  assert.equal(p.now().looking, false)
})

test('a save deleted from its own screen is never sent, dealt or brought back', async () => {
  const p = await dealt('ab')
  p.swipe('keep')
  p.s.drop('b')
  await p.answer(kept('a'))
  assert.equal(p.sent[1], 'pile "Food"')
  await p.answer({ pile: pile('Travel', 'bx') })
  assert.equal(p.top(), 'x')
  p.s.undo()
  assert.equal(p.top(), 'ax')
})

test('leaving lets the queue finish, and asks for no more piles', async () => {
  const p = await dealt('ab')
  p.swipe('keep')
  p.swipe('letGo')
  let over = false
  p.s.leave().then(() => {
    over = true
  })
  await p.answer(kept('a'))
  assert.equal(over, false)
  await p.fail()
  assert.equal(over, true)
  assert.deepEqual(p.said, ['Not saved. No connection'])
  assert.equal(p.sent.filter(s => s.startsWith('pile')).length, 0)
})

// A server that keeps its saves, and does with each request what `fates` says:
// `lost` does it and loses the answer, `down` never hears of it, `silent` does
// neither until it is given up.
type Fate = 'ok' | 'lost' | 'down' | 'silent'
function world(ids = 'abc') {
  const at = new Map([...ids].map(id => [id, 'library']))
  const fates: Fate[] = []
  const sent: string[] = []
  const said: string[] = []
  let stopped = 0
  const onTheWay: (() => void)[] = []
  const call =
    <A, T>(name: string, act: (arg: A) => T) =>
    (arg?: unknown, signal?: AbortSignal): Promise<T> => {
      const fate = fates.shift() ?? 'ok'
      sent.push(`${name} ${JSON.stringify(arg)}`)
      const cut = () => new ApiRequestError(0, 'network', 'fetch failed: java.net.ConnectException')
      if (fate === 'silent')
        return new Promise((_, fail) => {
          onTheWay.push(() => act(arg as A))
          signal?.addEventListener('abort', () => {
            stopped++
            fail(cut())
          })
        })
      const answer = fate === 'down' ? undefined : act(arg as A)
      return fate === 'ok' ? Promise.resolve(answer as T) : Promise.reject(cut())
    }
  type Ids = { keep: string[]; letGo: string[] }
  let now!: Sitting
  const s = sitting(
    {
      nextPile: call('pile', () => ({
        pile: pile(
          'Food',
          [...at]
            .filter(([, w]) => w === 'library')
            .map(([id]) => id)
            .join(''),
        ),
      })),
      declutter: call('decide', ({ keep, letGo }: Ids) => {
        for (const id of keep) at.set(id, 'kept')
        // As the server does: what was kept is no longer one to let go of.
        for (const id of letGo) if (at.get(id) === 'library') at.set(id, 'trash')
        return { kept: keep, letGo: letGo.filter(id => at.get(id) === 'trash') }
      }),
      undoDeclutter: call('undo', ({ keep, letGo }: Ids) => {
        for (const id of [...keep, ...letGo]) at.set(id, 'library')
        return { ok: true as const }
      }),
    },
    m => said.push(m),
    next => {
      now = next
    },
  )
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r))
  }
  return {
    s,
    at,
    sent,
    said,
    settle,
    fates: (...f: Fate[]) => fates.push(...f),
    stopped: () => stopped,
    // What was given up arrives after all.
    land: () => {
      for (const act of onTheWay.splice(0)) act()
    },
    top: () => cards(now.deck),
    now: () => now,
    swipe: (side: Side) => s.swipe(side, now.deck.cards[0].id),
  }
}
async function opened(ids?: string) {
  const w = world(ids)
  w.s.start()
  await w.settle()
  w.sent.length = 0
  return w
}

test('a lost answer is taken back before anything behind it goes', async () => {
  const w = await opened()
  w.fates('lost')
  w.swipe('letGo')
  w.swipe('keep')
  await w.settle()
  assert.equal(w.top(), 'ac')
  assert.equal(w.at.get('a'), 'library')
  assert.equal(w.at.get('b'), 'kept')
  assert.deepEqual(w.sent, [
    'decide {"keep":[],"letGo":["a"]}',
    'undo {"keep":[],"letGo":["a"]}',
    'decide {"keep":["b"],"letGo":[]}',
  ])
  assert.deepEqual(w.said, ["Not saved. Can't reach Kothai"])
})

test('a refusal is not taken back: it changed nothing', async () => {
  const p = await dealt()
  p.swipe('letGo')
  await p.fail()
  assert.equal(p.sent.length, 1)
})

test('a server that broke down may have done it first, so that is taken back', async () => {
  const p = await dealt()
  p.swipe('letGo')
  await p.fail(new ApiRequestError(502, 'network', 'unreadable response (502)'))
  assert.equal(p.sent[1], 'undo {"keep":[],"letGo":["a"]}')
  assert.deepEqual(p.said, ["Not saved. Can't reach Kothai"])
})

test('a lost answer that could not be taken back is, by the Undo already pressed', async () => {
  const w = await opened()
  w.fates('lost', 'down')
  w.swipe('letGo')
  w.s.undo()
  await w.settle()
  assert.equal(w.top(), 'abc')
  assert.equal(w.at.get('a'), 'library')
})

for (const [first, then, state] of [
  ['letGo', 'keep', 'kept'],
  // The server lets go of nothing kept, so the lost keep has to go first.
  ['keep', 'letGo', 'trash'],
] as const)
  test(`a lost ${first} swiped again as ${then} ends as ${state}`, async () => {
    const w = await opened()
    w.fates('lost', 'down')
    w.swipe(first)
    await w.settle()
    assert.equal(w.top(), 'abc')
    w.swipe(then)
    await w.settle()
    assert.equal(w.at.get('a'), state)
    assert.equal(w.top(), 'bc')
    await w.s.leave()
    assert.equal(w.at.get('a'), state)
  })

test('leaving takes back every lost answer still out, in one request', async () => {
  const w = await opened()
  w.fates('lost', 'down')
  w.swipe('letGo')
  await w.settle()
  // Put back on top; its neighbour is lost too once the first is settled.
  w.fates('ok', 'ok')
  w.swipe('letGo')
  await w.settle()
  w.fates('lost', 'down')
  w.swipe('letGo')
  await w.settle()
  w.sent.length = 0
  await w.s.leave()
  assert.deepEqual(w.sent, ['undo {"keep":[],"letGo":["b"]}'])
  assert.equal(w.at.get('a'), 'trash')
  assert.equal(w.at.get('b'), 'library')
  assert.equal(w.said.length, 2)
})

test('what could not be taken back on leaving is said, for it may be in the trash', async () => {
  const w = await opened()
  w.fates('lost', 'down', 'down')
  w.swipe('letGo')
  await w.settle()
  await w.s.leave()
  assert.equal(w.at.get('a'), 'trash')
  assert.equal(w.said.at(-1), 'A save that came back may be in the trash. Restore it in Settings')
})

test('a save deleted from its own screen is not brought back on leaving', async () => {
  const w = await opened()
  w.fates('lost', 'down')
  w.swipe('letGo')
  await w.settle()
  w.s.drop('a')
  w.sent.length = 0
  await w.s.leave()
  assert.deepEqual(w.sent, [])
})

// The same, while the sitting is still finishing: deleted from Everything, it
// was restored by the last take-back, for the screen had stopped listening.
test('nor is one deleted after the screen was left, while a swipe was on its way', async t => {
  const w = await opened()
  w.fates('lost', 'down')
  w.swipe('letGo')
  await w.settle()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  w.fates('silent')
  w.swipe('letGo')
  const left = w.s.leave()
  w.s.drop('a')
  w.sent.length = 0
  t.mock.timers.tick(15_000)
  await left
  assert.deepEqual(w.sent, [])
  // Asked of the source, as data.ts needs a phone to run.
  const data = readFileSync(new URL('../../apps/mobile/src/lib/data.ts', import.meta.url), 'utf8')
  assert.match(data, /return \(\) => \{\s*const left = pile\.leave\(\)[^}]*left\.then\(\(\) => \{[^}]*\bstop\(\)/)
})

test('a request given up is stopped, and those behind it come back at once with one message', async t => {
  const w = await opened('abcd')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  w.fates('silent')
  w.swipe('letGo')
  w.swipe('keep')
  w.swipe('letGo')
  await w.settle()
  t.mock.timers.tick(15_000)
  await w.settle()
  assert.equal(w.stopped(), 1)
  assert.equal(w.top(), 'abcd')
  assert.deepEqual(w.said, ['Not saved. The server took too long'])
  // Only the one that was sent is taken back.
  assert.deepEqual(w.sent, ['decide {"keep":[],"letGo":["a"]}', 'undo {"keep":[],"letGo":["a"]}'])
})

test('an Undo waiting behind a silent request leaves its card decided', async t => {
  const w = await opened()
  w.swipe('letGo')
  await w.settle()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  w.fates('silent')
  w.swipe('letGo')
  w.s.undo()
  w.s.undo()
  assert.equal(w.top(), 'abc')
  await w.settle()
  t.mock.timers.tick(15_000)
  await w.settle()
  assert.equal(w.top(), 'bc')
  assert.equal(w.at.get('a'), 'trash')
  assert.equal(w.at.get('b'), 'library')
  assert.equal(w.said.length, 1)
})

test('a new sitting deals only once the last one has been sent', async () => {
  const w = await opened()
  let sent!: () => void
  w.s.leave()
  w.s.start(
    new Promise<void>(r => {
      sent = r
    }),
  )
  await w.settle()
  assert.deepEqual(w.sent, [])
  sent()
  await w.settle()
  assert.equal(w.sent.length, 1)
})

test('a sitting left before it dealt still stands for the one before it', async () => {
  const w = world()
  let sent!: () => void
  w.s.start(
    new Promise<void>(r => {
      sent = r
    }),
  )
  let over = false
  w.s.leave().then(() => {
    over = true
  })
  await w.settle()
  assert.equal(over, false)
  sent()
  await w.settle()
  assert.equal(over, true)
  assert.deepEqual(w.sent, [])
})

test('the same sitting started again waits for its own leaving', async () => {
  const w = await opened()
  w.swipe('letGo')
  w.s.start(w.s.leave())
  await w.settle()
  assert.deepEqual(w.sent, ['decide {"keep":[],"letGo":["a"]}', 'pile undefined'])
})

test('a swipe whose earlier answer cannot be taken back asks once, not twice', async () => {
  const w = await opened()
  w.fates('lost', 'down', 'down')
  w.swipe('letGo')
  await w.settle()
  w.sent.length = 0
  w.swipe('keep')
  await w.settle()
  assert.deepEqual(w.sent, ['undo {"keep":[],"letGo":["a"]}'])
  assert.equal(w.top(), 'abc')
})

for (const [first, then, state, words] of [
  ['letGo', 'keep', 'trash', 'The last one may still be let go. Press Undo to bring it back.'],
  ['keep', 'letGo', 'kept', 'The last one may still be kept. Press Undo to bring it back.'],
] as const) {
  test(`${first}, Undo, ${then} with no server says where the save may be, and Undo brings it back`, async () => {
    const w = await opened()
    w.swipe(first)
    await w.settle()
    w.fates('down', 'down')
    w.s.undo()
    w.swipe(then)
    await w.settle()
    assert.deepEqual(w.said, [words])
    assert.equal(w.top(), 'bc')
    assert.equal(w.at.get('a'), state)
    w.s.undo()
    await w.settle()
    assert.equal(w.top(), 'abc')
    assert.equal(w.at.get('a'), 'library')
  })

  test(`${first}, Undo, ${then} with a silent server says the same`, async t => {
    const w = await opened()
    w.swipe(first)
    await w.settle()
    t.mock.timers.enable({ apis: ['setTimeout'] })
    w.fates('silent')
    w.s.undo()
    w.swipe(then)
    await w.settle()
    t.mock.timers.tick(15_000)
    await w.settle()
    assert.deepEqual(w.said, [words])
    assert.equal(w.at.get('a'), state)
    w.s.undo()
    await w.settle()
    assert.equal(w.at.get('a'), 'library')
  })
}

test('the Undo it speaks of brings back that card, though others were swiped after it', async () => {
  const w = await opened()
  w.swipe('letGo')
  await w.settle()
  w.fates('down', 'down')
  w.s.undo()
  w.swipe('keep')
  w.swipe('keep')
  await w.settle()
  assert.deepEqual(w.said, ['The last one may still be let go. Press Undo to bring it back.'])
  w.s.undo()
  await w.settle()
  assert.equal(w.top(), 'ac')
  assert.equal(w.at.get('a'), 'library')
  assert.equal(w.at.get('b'), 'kept')
  assert.equal(`${place(w.now().deck)} of ${w.now().deck.size}`, '2 of 3')
})

// a and b are swiped as `first`, both undone, then both swiped as `then`, with
// no server from the Undos on.
async function twoLost(first: Side, then: Side) {
  const w = await opened('abcd')
  w.swipe(first)
  w.swipe(first)
  await w.settle()
  w.fates('down', 'down', 'down', 'down')
  w.s.undo()
  w.s.undo()
  w.swipe(then)
  w.swipe(then)
  await w.settle()
  return w
}
for (const [first, then, words] of [
  ['letGo', 'keep', 'The last 2 may still be let go. Press Undo to bring them back.'],
  ['keep', 'letGo', 'The last 2 may still be kept. Press Undo to bring them back.'],
] as const)
  test(`two saves that are not where their cards say are both spoken of: ${first}, then ${then}`, async () => {
    const w = await twoLost(first, then)
    assert.equal(w.said.at(-1), words)
    w.s.undo()
    w.s.undo()
    await w.settle()
    assert.equal(w.top(), 'abcd')
    assert.deepEqual([w.at.get('a'), w.at.get('b')], ['library', 'library'])
  })

test('"the last 2" is not said when a card between them was saved', async () => {
  const w = await opened('abcd')
  const lose = async () => {
    w.fates('down', 'down')
    w.s.undo()
    w.swipe('keep')
    await w.settle()
  }
  w.swipe('letGo')
  await w.settle()
  await lose()
  w.swipe('keep')
  w.swipe('letGo')
  await w.settle()
  await lose()
  assert.deepEqual([w.at.get('a'), w.at.get('b'), w.at.get('c')], ['trash', 'kept', 'trash'])
  assert.equal(w.said.at(-1), 'The last one may still be let go. Press Undo to bring it back.')
})

test('where a save may be is said before that another card came back', async t => {
  const w = await opened()
  w.swipe('letGo')
  await w.settle()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  w.fates('silent')
  w.swipe('keep')
  w.s.undo()
  w.s.undo()
  w.swipe('keep')
  await w.settle()
  t.mock.timers.tick(15_000)
  await w.settle()
  assert.equal(w.at.get('a'), 'trash')
  assert.deepEqual(w.said, ['The last one may still be let go. Press Undo to bring it back.'])
})

test('an Undo whose answer is lost is not said to have failed, and leaving does not retry it', async () => {
  const w = await opened()
  w.swipe('letGo')
  await w.settle()
  w.fates('lost')
  w.s.undo()
  await w.settle()
  assert.deepEqual(w.said, ['That may not have been undone. Press Undo to try again'])
  assert.equal(w.top(), 'bc')
  w.sent.length = 0
  await w.s.leave()
  assert.deepEqual(w.sent, [])
})

test('an Undo that was never sent is said not to have been done', async t => {
  const w = await opened()
  w.swipe('letGo')
  await w.settle()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  w.fates('silent')
  w.s.another()
  w.s.undo()
  await w.settle()
  t.mock.timers.tick(15_000)
  await w.settle()
  assert.deepEqual(w.said, ['Not undone. The server took too long'])
})

async function givenUp(t: { mock: typeof import('node:test').mock }) {
  const w = await opened()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  w.fates('silent')
  w.swipe('letGo')
  await w.settle()
  t.mock.timers.tick(15_000)
  await w.settle()
  assert.equal(w.sent.length, 2)
  w.land()
  assert.equal(w.at.get('a'), 'trash')
  return w
}

test('a request that lands after it was given up is taken back on leaving', async t => {
  const w = await givenUp(t)
  await w.s.leave()
  assert.equal(w.at.get('a'), 'library')
})

test('one decided again since is left as decided', async t => {
  const w = await givenUp(t)
  w.swipe('letGo')
  await w.settle()
  w.sent.length = 0
  await w.s.leave()
  assert.deepEqual(w.sent, [])
  assert.equal(w.at.get('a'), 'trash')
})

test('one let go of earlier is brought back from the end of its pile, and put back there if that fails', async () => {
  const p = await dealt('ab')
  p.swipe('letGo')
  await p.answer(gone('a'))
  p.swipe('keep')
  await p.answer(kept('b'))
  await p.answer({ pile: pile('Travel', 'xy') })
  p.sent.length = 0

  p.s.restore('a')
  await p.settle()
  assert.deepEqual(p.sent, ['undo {"keep":[],"letGo":["a"]}'])
  assert.deepEqual(
    p.now().deck.past.map(d => d.item.id),
    ['b'],
  )
  assert.deepEqual(p.top(), 'xy', 'not dealt into the pile that has come since')
  await p.fail()
  assert.deepEqual(
    p.now().deck.past.map(d => d.item.id),
    ['a', 'b'],
  )
  assert.match(p.said.at(-1) ?? '', /^Not brought back\./)
})

test('what was just decided is not offered as worth another look', () => {
  const pick = (id: string) => ({ item: { id } })
  const decided = [{ item: { id: 'a' }, side: 'letGo' }] as unknown as Deck['past']
  assert.deepEqual(undecided([pick('a'), pick('b')], decided), [pick('b')])
})
