// A server whose library is not open: a fault no route expects, answered in the
// same shape as every other refusal.
const { createServer } = await import('../../../apps/server/router.ts')

import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { listenOnLoopback } from '../../helpers/http.ts'

const server = createServer()
const BASE = `http://127.0.0.1:${await listenOnLoopback(server)}`
after(() => server.close())

test('the router catch-all 500 carries code internal', async () => {
  // A cookie, so the gate has to look in the library to answer.
  const res = await fetch(`${BASE}/api/v1/spaces`, { headers: { cookie: 'stash_session=x' } })
  assert.equal(res.status, 500)
  assert.equal(((await res.json()) as { code: string }).code, 'internal')
})

test('info answers even so: it reads nothing from the library', async () => {
  const body = (await (await fetch(`${BASE}/api/v1/info`)).json()) as { signIn: string[] }
  assert.deepEqual(body.signIn, ['password'])
})
