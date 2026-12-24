import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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

// Expo wants a full version there and cannot read .nvmrc. CI and the image once
// ran a different Node from everyone else (ci.yml), and nothing said so.
test("the store builds run the repository's Node", () => {
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  assert.equal(JSON.parse(read('apps/mobile/eas.json')).build.production.node.split('.')[0], read('.nvmrc').trim())
})
