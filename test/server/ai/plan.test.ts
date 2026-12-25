// What a model's reply to "what does this want?" is read as. The danger is one
// way only: half an instruction, or a wrong one, carried out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planFor } from '../../../apps/server/ai/plan.ts'

const read = (raw: string) => planFor(async () => raw, 'q', [], [])
const file = (g: object) => read(JSON.stringify({ want: 'file', groups: [g] }))

test('a plan is read out of its fence, and past what was thought first', async () => {
  assert.deepEqual(await read('<think>{"want":"file"}</think>```json\n{"want":"answer"}\n```'), { want: 'answer' })
  assert.deepEqual(await read('{"want":"gather","about":"a bakery","searches":["bread","bread"," shop  fit "]}'), {
    want: 'gather',
    about: 'a bakery',
    searches: ['bread', 'shop fit'],
  })
})

test('anything short of a whole instruction is no plan', async () => {
  for (const raw of [
    '',
    'file them',
    '{"want":"file"}',
    '{"want":"file","groups":[]}',
    '{"want":"delete"}',
    '{"want":',
  ])
    assert.equal(await read(raw), null, raw)
  assert.equal(await file({ about: 'drones', searches: ['drone'] }), null, 'nowhere to put them')
  assert.equal(await file({ space: 'Drones' }), null, 'nothing to put there')
  assert.equal(await file({ about: 'drones', searches: [], space: 'Drones' }), null, 'no way to find them')
  assert.ok(await file({ shown: true, space: 'Drones' }))
})

test('the model is told the spaces there are, and which message is the last', async () => {
  let asked = ''
  const ask = async (_: string, user: string) => {
    asked = user
    return ''
  }
  await planFor(ask, 'put these in work', [{ role: 'user', text: 'show me drones' }], ['Work'])
  assert.match(asked, /You: show me drones[\s\S]*\["Work"\][\s\S]*LAST MESSAGE: put these in work$/)
})
