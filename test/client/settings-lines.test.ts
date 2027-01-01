// The state each line of the Settings index gives. The index exists so that a
// failed backup or unread saves show without opening a page, so what matters is
// that trouble outranks the everyday state, and is marked.
import test from 'node:test'
import assert from 'node:assert/strict'
import type { Backups, Jobs, Key, Member, Settings } from '@kothai/api'
import { settingsLine } from '../../apps/web/domain/settingsLine.ts'

const cfg = (endpoint: object) =>
  ({
    endpoint: { providerId: null, host: null, ...endpoint },
    catalogue: [{ id: 'openai', label: 'OpenAI' }],
  }) as Settings
const jobs = (over: Partial<Jobs> = {}): Jobs => ({
  count: 0,
  waiting: 0,
  running: 0,
  failed: 0,
  estimate: { costUsd: null, minutes: null },
  ...over,
})
const openai = cfg({ configured: true, providerId: 'openai', host: 'api.openai.com' })

test('AI names the service, its host when it has no name, or says it is off', () => {
  assert.deepEqual(settingsLine.ai(openai, jobs()), { text: 'Connected to OpenAI' })
  assert.deepEqual(settingsLine.ai(openai, null), { text: 'Connected to OpenAI' })
  assert.equal(settingsLine.ai(cfg({ configured: true, host: 'nas:8000' }), null).text, 'Connected to nas:8000')
  assert.equal(settingsLine.ai(cfg({ configured: false }), jobs({ failed: 2 })).text, 'Not connected')
})

test('AI says what failed before what is unread, and that before what is under way', () => {
  const all = { failed: 2, count: 1, waiting: 3, running: 1 }
  assert.deepEqual(settingsLine.ai(openai, jobs(all)), { text: '2 saves could not be read', alert: true })
  assert.equal(settingsLine.ai(openai, jobs({ ...all, failed: 0 })).text, '1 save not read yet')
  assert.equal(settingsLine.ai(openai, jobs({ waiting: 3, running: 1 })).text, 'Reading 4 saves')
})

test('Backups marks a failure, even with an older copy kept', () => {
  const file = { name: 'a', kind: 'daily' as const, at: '2026-12-23T09:00:00Z', size: 1 }
  const b = (over: Partial<Backups>): Backups => ({
    enabled: true,
    every: 'day',
    weekday: 0,
    time: { hour: 3, zone: 'UTC' },
    keep: 5,
    files: [],
    failure: null,
    ...over,
  })
  const failure = { at: '2026-12-23T11:00:00Z', error: 'disk full' }
  assert.equal(settingsLine.backups(b({ files: [file], failure })).alert, true)
  assert.match(settingsLine.backups(b({ files: [file] })).text, /^Last backup /)
  assert.equal(settingsLine.backups(b({})).text, 'No backup yet')
  assert.equal(settingsLine.backups(b({ enabled: false, files: [file] })).text, 'Automatic backups are off')
})

test('Keys counts them', () => {
  assert.equal(settingsLine.keys([]).text, 'No keys yet')
  assert.equal(settingsLine.keys([{}] as Key[]).text, '1 key')
  assert.equal(settingsLine.keys([{}, {}] as Key[]).text, '2 keys')
})

test('People says how many share the library, or that someone has been asked', () => {
  const [member, invite] = [{} as Member, { id: 'i', createdAt: '', expiresAt: '' }]
  assert.equal(settingsLine.people({ members: [member], invites: [] }).text, 'Only you')
  assert.equal(settingsLine.people({ members: [member], invites: [invite] }).text, '1 invitation sent')
  assert.equal(settingsLine.people({ members: [member, member], invites: [invite] }).text, '2 people')
})
