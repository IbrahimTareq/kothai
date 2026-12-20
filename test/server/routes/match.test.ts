import test from 'node:test'
import assert from 'node:assert/strict'
import { match } from '../../../apps/server/routes/match.ts'
import type { Route } from '../../../apps/server/routes/match.ts'

const route = (method: string, path: string): Route => [method, path, () => `${method} ${path}`]
const ROUTES = [
  route('GET', '/items/:id'),
  route('PATCH', '/items/:id'),
  route('GET', '/items/duplicates'),
  route('PUT', '/spaces/:id/items/:itemId'),
]
const found = (method: string, path: string) => {
  const m = match(ROUTES, method, path)
  return m && m !== 'method' ? m : null
}

test('a path with a name in it gives that name', () => {
  assert.equal(found('PATCH', '/items/a1')?.params.id, 'a1')
  assert.deepEqual({ ...found('PUT', '/spaces/s%201/items/i2')?.params }, { id: 's 1', itemId: 'i2' })
})

test('a fixed path wins over a named one, whatever the order', () => {
  const m = found('GET', '/items/duplicates')
  assert.deepEqual({ ...m?.params }, {})
})

test('a known path asked with another method is told apart from an unknown one', () => {
  assert.equal(match(ROUTES, 'DELETE', '/items/a1'), 'method')
  assert.equal(match(ROUTES, 'GET', '/nothing'), null)
  assert.equal(match(ROUTES, 'GET', '/items/a1/more'), null)
  assert.equal(match(ROUTES, 'GET', '/items/'), null)
})

test('a broken escape is no path at all, not a crash', () => {
  assert.equal(match(ROUTES, 'GET', '/items/%E0%A4%A'), null)
})
