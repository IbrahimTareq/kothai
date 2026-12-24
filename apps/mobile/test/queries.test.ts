// Here and not in the repo's test/mobile: it runs the installed query-core, which
// `pnpm test` cannot count on, the app being installed on its own.
import { ApiRequestError } from '@kothai/api'
import { MutationObserver, type QueryClient } from '@tanstack/react-query'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { keepCurrent } from '../src/lib/current.ts'
import { libraryClient } from '../src/lib/queries.ts'

const A = { server: 'a' }
const B = { server: 'b' }
const gone = () => new ApiRequestError(401, 'unauthorized', 'No such key')
const settle = () => new Promise(r => setTimeout(r, 20))

function phone() {
  const seen = { at: A as typeof A | null, reason: '' }
  const current = keepCurrent<typeof A>({
    store: async () => {},
    clear: async () => {},
    show: (at, reason) => Object.assign(seen, { at, reason }),
  })
  current.start(A)
  const clientFor = (at: typeof A) =>
    libraryClient(
      () => current.is(at),
      why => current.leave(at, why),
    )
  return { seen, current, clientFor }
}

// A change on its way, as useItemActions makes it: its success writes to the cache.
function change(client: QueryClient) {
  let end = { ok: () => {}, fail: (_: Error) => {} }
  const answer = new Promise<string>((ok, fail) => {
    end = { ok: () => ok('from A'), fail }
  })
  new MutationObserver(client, {
    mutationFn: () => answer,
    onSuccess: item => client.setQueryData(['item', '1'], item),
  })
    .mutate()
    .catch(() => {})
  return end
}

// What each way of leaving A does, in the app's order.
const ways = {
  'a switch': async (p: ReturnType<typeof phone>, a: QueryClient) => {
    await p.current.signIn(B)
    a.clear()
  },
  'a disconnect and a new connection': async (p: ReturnType<typeof phone>, a: QueryClient) => {
    a.clear()
    await p.current.leave(A, '')
    await p.current.signIn(B)
  },
}

for (const [way, go] of Object.entries(ways)) {
  test(`a change that ends in 401 after ${way} signs nobody out`, async () => {
    const p = phone()
    const a = p.clientFor(A)
    const late = change(a)
    await settle()
    await go(p, a)
    late.fail(gone())
    await settle()
    assert.deepEqual(p.seen, { at: B, reason: '' })
  })

  test(`a change that succeeds after ${way} is not in the new library`, async () => {
    const p = phone()
    const a = p.clientFor(A)
    const late = change(a)
    await settle()
    await go(p, a)
    const b = p.clientFor(B)
    late.ok()
    await settle()
    assert.equal(b.getQueryData(['item', '1']), undefined)
    assert.deepEqual(p.seen, { at: B, reason: '' })
  })
}

test('a change that ends in 401 after a disconnect does not call it a sign-out', async () => {
  const p = phone()
  const a = p.clientFor(A)
  const late = change(a)
  await settle()
  a.clear()
  await p.current.leave(A, '')
  late.fail(gone())
  await settle()
  assert.deepEqual(p.seen, { at: null, reason: '' })
})

test('a 401 to the old library while the new key is being stored signs nobody out', async () => {
  const p = phone()
  const a = p.clientFor(A)
  let refuse = (_: Error) => {}
  const asked = a.fetchQuery({
    queryKey: ['items'],
    queryFn: () =>
      new Promise((_, no) => {
        refuse = no
      }),
  })
  const signingIn = p.current.signIn(B)
  refuse(gone())
  await assert.rejects(asked)
  await signingIn
  await settle()
  assert.deepEqual(p.seen, { at: B, reason: '' })
})

test('a 401 from the current server signs the phone out, from a query or a change', async () => {
  for (const by of ['query', 'change']) {
    const p = phone()
    await p.current.signIn(B)
    const b = p.clientFor(B)
    if (by === 'change') change(b).fail(gone())
    else await assert.rejects(b.fetchQuery({ queryKey: ['items'], queryFn: () => Promise.reject(gone()) }))
    await settle()
    assert.equal(p.seen.at, null, by)
    assert.match(p.seen.reason, /signed out/, by)
  }
})
