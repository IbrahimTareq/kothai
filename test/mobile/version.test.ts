import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildNumber } from '../../apps/mobile/version.js'

test('a later version always has a higher number', () => {
  const versions = ['0.9.0', '0.9.1', '0.10.0', '1.0.0', '1.0.99', '1.1.0', '2.0.0']
  const numbers = versions.map(buildNumber)
  assert.deepEqual(numbers, [900, 901, 1000, 10000, 10099, 10100, 20000])
})
test('a version whose number could go backwards stops the build', () => {
  for (const v of ['1.100.0', '1.0.100', '1.0.0-beta', '1.0', '']) assert.throws(() => buildNumber(v))
})
