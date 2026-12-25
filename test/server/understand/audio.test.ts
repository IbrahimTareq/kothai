// What an item says of its audio (understand/audio.ts): where it plays from, and
// how far its transcript is.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { add, get, model, reset, u } from '../../helpers/work.ts'
import { patchItem, setContent } from '../../../apps/server/core/db/items.ts'

const { audioOf } = await import('../../../apps/server/understand/audio.ts')

beforeEach(async () => {
  await reset()
  model.on.speech = true
  model.perMinute = 0.0045
})
const episode = (more = {}) =>
  add({ audioUrl: 'https://cdn.example/a.mp3', audioSeconds: 7200, fetchedAt: 'x', ...more }).id
const of = (id: string) => audioOf(get(id))

test('an item with no audio says so and asks nothing', () => {
  assert.deepEqual(of(add().id), { src: null, seconds: null, state: 'none', note: null, costUsd: null })
  assert.equal(of(add({ audioNote: 'Spotify…' }).id).note, 'Spotify…')
})

test('an episode with no transcript offers one, with its price where that is known', () => {
  const src = 'https://cdn.example/a.mp3'
  assert.deepEqual(of(episode()), { src, seconds: 7200, state: 'ask', note: null, costUsd: 0.54 })
  assert.equal(of(episode({ audioSeconds: null })).costUsd, null)
  model.perMinute = null
  assert.equal(of(episode()).costUsd, null)
})

test('with no speech model it is off, and its price is nobody’s', () => {
  model.on.speech = false
  const { state, costUsd } = of(episode())
  assert.deepEqual([state, costUsd], ['off', null])
})

test('with its transcript it is done, whatever is connected', () => {
  model.on.speech = false
  const id = episode()
  setContent(u, id, 'transcript', '[0:00] words')
  assert.equal(of(id).state, 'done')
  const silent = episode()
  patchItem(u, silent, { transcribedAt: 'now', audioNote: 'No speech was found in this episode.' })
  assert.deepEqual([of(silent).state, of(silent).note], ['done', 'No speech was found in this episode.'])
})
