import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { added, loudness, phoneLanguage, whyNot } from '../../apps/mobile/src/lib/voice.ts'

test('what is said goes after what was written', () => {
  assert.equal(added('', 'buy vinyl'), 'buy vinyl')
  assert.equal(added('For the shop: ', 'buy vinyl'), 'For the shop: buy vinyl')
})

test('silence is flat, and a shout fills the wave', () => {
  assert.deepEqual([-2, 0, 4, 10].map(loudness), [0, 0, 0.5, 1])
})

test('the language is one the recogniser can be asked for', () => {
  assert.match(phoneLanguage(), /^[a-z]{2,3}-[A-Z]{2}$/)
})

test('a refused microphone says where to allow it', () => {
  assert.match(whyNot('not-allowed'), /settings/)
  assert.ok(whyNot('anything new'))
})

// Each plugin that was told `false` blocks the permission for all of them, and
// voice then failed as if the person had refused.
test('nothing blocks the microphone in the built app', () => {
  const app = readFileSync(new URL('../../apps/mobile/app.json', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /"microphonePermission": false/)
  assert.ok(!JSON.parse(app).expo.android.blockedPermissions.includes('android.permission.RECORD_AUDIO'))
})
