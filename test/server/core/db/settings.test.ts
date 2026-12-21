// One row of settings per user: a model name per role, whether first run is
// done, and whether the daily backup is on.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { _useMemoryDb, ownerId } from '../../../../apps/server/core/db/open.ts'
import * as settings from '../../../../apps/server/core/db/settings.ts'

let u = ''
beforeEach(() => {
  _useMemoryDb()
  u = ownerId()
})

test('a new install has no models, is not configured, and backs up daily', () => {
  assert.deepEqual(settings.get(u), { llm: '', embed: '', vision: '' })
  assert.equal(settings.isConfigured(u), false)
  assert.equal(settings.backupsOn(u), true)
})

test('a patch changes only the roles it names, and an empty string clears one', () => {
  settings.save(u, { models: { llm: 'a', embed: 'b', vision: 'c' } })
  settings.save(u, { models: { embed: 'b2' } })
  assert.deepEqual(settings.get(u), { llm: 'a', embed: 'b2', vision: 'c' })
  settings.save(u, { models: { llm: '' } })
  assert.equal(settings.get(u).llm, '')
})

test('the flags are kept apart from the models', () => {
  settings.save(u, { configured: true, backups: false })
  settings.save(u, { models: { llm: 'a' } })
  assert.equal(settings.isConfigured(u), true)
  assert.equal(settings.backupsOn(u), false)
  settings.save(u, { backups: true })
  assert.equal(settings.backupsOn(u), true)
})

test('another user has their own', () => {
  settings.save(u, { configured: true, models: { llm: 'a' } })
  assert.equal(settings.isConfigured('other'), false)
  assert.equal(settings.get('other').llm, '')
})

// OpenAI switches both off on 2027-01-14. Only the exact old defaults move: a
// name someone typed for their own endpoint is theirs.
test('stored models that are being switched off are replaced, and no others', () => {
  settings.save(u, { models: { llm: 'gpt-4o-mini', vision: 'openai/gpt-4.1-mini', embed: 'my-gpt-4o-mini' } })
  const at = (baseUrl: string) => ({ baseUrl, apiKey: null, providerId: null })
  const openai = at('https://api.openai.com/v1')
  const mine = at('http://10.0.0.5:8000/v1')
  // A gateway of the person's own may serve anything under that name, for ever.
  settings.replaceRetired(u, { llm: mine, vision: mine, embed: mine })
  assert.equal(settings.get(u).llm, 'gpt-4o-mini')
  settings.replaceRetired(u, { llm: openai, vision: at('https://openrouter.ai/api/v1'), embed: openai })
  assert.deepEqual(settings.get(u), { llm: 'gpt-6-luna', vision: 'openai/gpt-6-luna', embed: 'my-gpt-4o-mini' })
})
