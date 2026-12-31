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
  assert.deepEqual(settings.get(u), { llm: '', embed: '', vision: '', speech: '' })
  assert.equal(settings.isConfigured(u), false)
  assert.equal(settings.backups(u).enabled, true)
})

test('a patch changes only the roles it names, and an empty string clears one', () => {
  settings.save(u, { models: { llm: 'a', embed: 'b', vision: 'c' } })
  settings.save(u, { models: { embed: 'b2' } })
  assert.deepEqual(settings.get(u), { llm: 'a', embed: 'b2', vision: 'c', speech: '' })
  settings.save(u, { models: { llm: '' } })
  assert.equal(settings.get(u).llm, '')
})

test('the flags are kept apart from the models', () => {
  settings.save(u, { configured: true, backups: false })
  settings.save(u, { models: { llm: 'a' } })
  assert.equal(settings.isConfigured(u), true)
  assert.equal(settings.backups(u).enabled, false)
  settings.save(u, { backups: true })
  assert.equal(settings.backups(u).enabled, true)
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
  settings.replaceRetired(u, { llm: mine, vision: mine, embed: mine, speech: mine })
  assert.equal(settings.get(u).llm, 'gpt-4o-mini')
  settings.replaceRetired(u, { llm: openai, vision: at('https://openrouter.ai/api/v1'), embed: openai, speech: openai })
  assert.deepEqual(settings.get(u), {
    llm: 'gpt-6-luna',
    vision: 'openai/gpt-6-luna',
    embed: 'my-gpt-4o-mini',
    speech: '',
  })
})

// Speech came after the others. An install already connected has it on after the
// upgrade, without a visit to Settings.
test('an install from before speech gets the model of the service it is on, once', () => {
  const at = (baseUrl: string | null) => {
    const ep = { baseUrl, apiKey: null, providerId: null }
    return { llm: ep, embed: ep, vision: ep, speech: ep }
  }
  const openai = at('https://api.openai.com/v1')
  settings.nameSpeech(u, openai)
  assert.equal(settings.get(u).speech, '', 'nothing connected yet: first run picks')
  settings.save(u, { configured: true, models: { llm: 'gpt-6-luna' } })
  settings.nameSpeech(u, at(null)) // Claude, which has none
  settings.nameSpeech(u, at('http://10.0.0.5:8000/v1'))
  assert.equal(settings.get(u).speech, '')
  settings.nameSpeech(u, openai)
  assert.equal(settings.get(u).speech, 'gpt-transcribe')
  settings.save(u, { models: { speech: '' } })
  settings.nameSpeech(u, openai)
  assert.equal(settings.get(u).speech, '', 'switched off stays off')
})
