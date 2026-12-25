import assert from 'node:assert/strict'
import test from 'node:test'
import { saves, toEach, toggle } from '../../apps/mobile/src/lib/pick.ts'

test('a tap picks a card or lets go of it, and the last one let go of ends it', () => {
  const one = toggle(null, 'a')
  const two = toggle(one, 'b')
  assert.deepEqual([...(two ?? [])], ['a', 'b'])
  assert.deepEqual([...(one ?? [])], ['a'], 'the one before is not changed')
  assert.deepEqual([...(toggle(two, 'a') ?? [])], ['b'])
  assert.equal(toggle(one, 'a'), null)
})

test('one that fails does not stop the rest, and is named', async () => {
  const done: string[] = []
  let running = 0
  let most = 0
  const failed = await toEach(['a', 'b', 'c', 'd', 'e', 'f'], async id => {
    most = Math.max(most, ++running)
    await new Promise(r => setTimeout(r, 1))
    running--
    if (id === 'b') throw new Error('gone')
    done.push(id)
  })
  assert.deepEqual([failed, done.sort()], [['b'], ['a', 'c', 'd', 'e', 'f']])
  assert.ok(most <= 4, 'a few at a time')
})

test('one save, or some', () => {
  assert.deepEqual([saves(1), saves(1200)], ['1 save', '1,200 saves'])
})
