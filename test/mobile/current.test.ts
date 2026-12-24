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

test('disconnecting keeps its own words over a sign-out that got there first', async () => {
  const { seen, current } = phone()
  await current.leave(A, 'signed out')
  await current.leave(A, '')
  assert.deepEqual(seen, { stored: null, shown: null, reason: '' })
})
