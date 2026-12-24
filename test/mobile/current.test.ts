import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepCurrent } from '../../apps/mobile/src/lib/current.ts'

const A = { server: 'a' }
const B = { server: 'b' }

// `stored` is what the keychain holds, `shown` what the screens are given.
function phone(store = async (_: typeof A) => {}) {
  const seen = { stored: A as typeof A | null, shown: A as typeof A | null, reason: '' }
  const current = keepCurrent<typeof A>({
    store: async at => {
      await store(at)
      seen.stored = at
    },
    clear: async () => {
      seen.stored = null
    },
    show: (at, reason) => Object.assign(seen, { shown: at, reason }),
  })
  current.start(A)
  return { seen, current }
}

test('signing in answers the connection it replaced', async () => {
  const { seen, current } = phone()
  assert.equal(await current.signIn(B), A)
  assert.deepEqual(seen, { stored: B, shown: B, reason: '' })
  assert.equal(current.is(A), false)
  assert.equal(current.is(B), true)
})

test('the old connection stops counting as soon as the new one is being stored', async () => {
  const { seen, current } = phone()
  const signingIn = current.signIn(B)
  assert.equal(current.is(A), false)
  await current.leave(A, 'signed out')
  await signingIn
  assert.deepEqual(seen, { stored: B, shown: B, reason: '' })
})

test('leaving a connection that was already replaced does nothing', async () => {
  const { seen, current } = phone()
  await current.signIn(B)
  await current.leave(A, 'signed out')
  assert.equal(current.is(B), true)
  assert.deepEqual(seen, { stored: B, shown: B, reason: '' })
})

test('a sign-in during a leave is not undone by it', async () => {
  const { seen, current } = phone()
  await Promise.all([current.leave(A, 'signed out'), current.signIn(B)])
  assert.deepEqual(seen, { stored: B, shown: B, reason: '' })
})

test('a connection that could not be stored gives way to the old one', async () => {
  const { seen, current } = phone(() => Promise.reject(new Error('locked')))
  await assert.rejects(current.signIn(B), /locked/)
  assert.equal(current.is(A), true)
  assert.deepEqual(seen, { stored: A, shown: A, reason: '' })
})

// Each store ends when the test says, in the order it says.
function slow() {
  const ends = new Map<typeof A, { ok: () => void; fail: () => void }>()
  const p = phone(at => new Promise((ok, no) => ends.set(at, { ok, fail: () => no(new Error('locked')) })))
  return { ...p, end: (at: typeof A) => ends.get(at) as { ok: () => void; fail: () => void } }
}
const C = { server: 'c' }

test('a sign-in that fails after a newer one was stored changes nothing', async () => {
  const { seen, current, end } = slow()
  const first = assert.rejects(current.signIn(B), /locked/)
  const second = current.signIn(C)
  end(C).ok()
  assert.equal(await second, A)
  end(B).fail()
  await first
  assert.equal(current.is(C), true)
  await current.leave(C, 'bye')
  assert.deepEqual(seen, { stored: null, shown: null, reason: 'bye' })
})

test('two sign-ins that both fail leave the old connection', async () => {
  const { seen, current, end } = slow()
  const both = [B, C].map(at => assert.rejects(current.signIn(at), /locked/))
  end(B).fail()
  end(C).fail()
  await Promise.all(both)
  assert.equal(current.is(A), true)
  assert.deepEqual(seen, { stored: A, shown: A, reason: '' })
})

for (const cleared of ['before', 'after'])
  test(`a sign-in that fails, a leave having cleared the phone ${cleared} that, leaves nobody connected`, async () => {
    const { promise, resolve } = Promise.withResolvers<void>()
    const seen = { shown: A as typeof A | null, reason: '' }
    let fail = () => {}
    const current = keepCurrent<typeof A>({
      store: () => new Promise((_, no) => (fail = () => no(new Error('locked')))),
      clear: () => promise,
      show: (at, reason) => Object.assign(seen, { shown: at, reason }),
    })
    current.start(A)
    const leaving = current.leave(A, 'signed out')
    const failing = assert.rejects(current.signIn(B), /locked/)
    const steps = [
      async () => {
        resolve()
        await leaving
      },
      async () => {
        fail()
        await failing
      },
    ]
    for (const step of cleared === 'before' ? steps : steps.reverse()) await step()
    assert.equal(current.is(null), true)
    assert.deepEqual(seen, { shown: null, reason: 'signed out' })
  })

test('disconnecting keeps its own words over a sign-out that got there first', async () => {
  const { seen, current } = phone()
  await current.leave(A, 'signed out')
  await current.leave(A, '')
  assert.deepEqual(seen, { stored: null, shown: null, reason: '' })
})
