// Every route is behind the password. Read from the table itself, so a route
// added later cannot be missed here.
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.KOTHAI_PASSWORD = 'gate-test'
const { routes } = await import('../../apps/server/router.ts')
const { call } = await import('../helpers/call.ts')
const { fresh } = await import('../helpers/library.ts')

test('no route answers without a session', async () => {
  fresh()
  assert.ok(routes.length > 40)
  for (const [method, path] of routes) {
    const r = await call(method, path.replace(/:\w+/g, 'x'), method === 'GET' ? undefined : {})
    assert.deepEqual([r.status, r.body.code], [401, 'auth_required'], `${method} ${path}`)
  }
})
