// What the app's Settings pages say and offer. The wording is a copy of the web's,
// so what is tested is what could mislead: a price, a zone, or an offer that a
// press could only fail at.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Backups, Settings, UsageGroup } from '@kothai/api'
import { IMPORT_SOURCES } from '@kothai/api/import-file'
import { canGoBack, indexWarning, type Job, jobsOf, servicesFor, whereLine } from '../../apps/mobile/src/lib/ai.ts'
import { ABOUT, importLine } from '../../apps/mobile/src/lib/imports.ts'
import { hasSchedule, scheduleLine, sizeOf } from '../../apps/mobile/src/lib/schedule.ts'
import { groupCost, usageLine } from '../../apps/mobile/src/lib/usage.ts'

const at = (configured: boolean, inherited = true, host: string | null = null) => ({
  configured,
  inherited,
  host,
  providerId: null,
})
const service = (id: string, label: string, embeds: boolean, speaks: boolean) => ({
  id,
  label,
  needsKey: id !== 'ollama-local',
  servesEmbeddings: embeds,
  servesSpeech: speaks,
  keyPrefixes: [],
  note: '',
})
const cfg = (main: string, over: object = {}) =>
  ({
    source: 'file',
    models: { llm: 'big', vision: 'big', embed: '', speech: '' },
    envModels: {},
    endpoint: { ...at(true), providerId: main },
    endpoints: { llm: at(true), vision: at(true), embed: at(false), speech: at(false) },
    catalogue: [
      service('claude', 'Claude', false, false),
      service('openai', 'OpenAI', true, true),
      service('ollama-local', 'Ollama', true, false),
    ],
    ...over,
  }) as unknown as Settings
const adds = (c: Settings) => jobsOf(c).flatMap(j => j.add ?? [])

test('a job nothing does can be given a service, but not where the server’s environment decides', () => {
  const claude = cfg('claude')
  assert.deepEqual(adds(claude), ['embed', 'speech'])
  assert.match(jobsOf(claude)[2].detail, /Ask only matches words right now\. Claude can’t do this\. Tap to add/)
  assert.deepEqual(adds(cfg('claude', { source: 'env' })), [])
  assert.equal(jobsOf(claude)[0].detail, 'big')
})

test('a service that is there with no model named is pointed to Advanced, not to another service', () => {
  const c = cfg('openai', { endpoints: { llm: at(true), vision: at(true), embed: at(true), speech: at(true) } })
  assert.match(jobsOf(c)[2].detail, /Name a model for this under Advanced/)
  assert.deepEqual(adds(c), [])
})

test('a server from before transcripts has three jobs', () => {
  const c = cfg('openai', { endpoints: { llm: at(true), vision: at(true), embed: at(true) } })
  assert.deepEqual(
    jobsOf(c).map(j => j.role),
    ['llm', 'vision', 'embed'],
  )
})

test('only services that can do the job are offered for it', () => {
  const offered = (job?: Job) => servicesFor(cfg('claude'), job).map(s => s.id)
  assert.deepEqual(offered(), ['claude', 'openai'])
  assert.deepEqual(offered('embed'), ['openai'])
  assert.deepEqual(offered('vision'), ['claude', 'openai'])
})

test('going back to the main service is offered only when it can do the job', () => {
  const own = { endpoints: { llm: at(true), vision: at(true), embed: at(true, false, 'nas:80'), speech: at(false) } }
  assert.equal(canGoBack(cfg('claude', own), 'embed'), false)
  assert.equal(canGoBack(cfg('openai', own), 'embed'), true)
  assert.equal(canGoBack(cfg('openai', own), 'vision'), false)
  assert.equal(whereLine(cfg('openai', own), 'embed'), 'Done by nas:80')
  assert.equal(whereLine(cfg('openai', own), 'vision'), 'Done by OpenAI')
})

test('indexing again is warned of only when search would move', () => {
  assert.equal(indexWarning(cfg('claude')), null)
  assert.match(
    indexWarning(cfg('openai', { endpoints: { llm: at(true), embed: at(true) } })) ?? '',
    /indexes everything you have saved again/,
  )
  assert.match(indexWarning(cfg('claude'), 'embed') ?? '', /will index everything/)
  assert.equal(indexWarning(cfg('openai', { endpoint: at(false) })), null)
})

const backups = (over: object = {}) =>
  ({
    enabled: true,
    every: 'day',
    weekday: 1,
    time: { hour: 3, zone: 'UTC' },
    keep: 5,
    files: [],
    failure: null,
    ...over,
  }) as Backups

test('a schedule names its time zone unless it is this phone’s', () => {
  assert.equal(scheduleLine(backups(), 'UTC'), 'Every day, soon after 3:00 AM. The newest 5 are kept')
  assert.match(scheduleLine(backups(), 'Australia/Sydney'), /3:00 AM UTC/)
  assert.match(
    scheduleLine(backups({ every: 'week', time: { hour: 0, zone: 'UTC' } }), 'UTC'),
    /Every Monday.*12:00 AM/,
  )
  assert.match(scheduleLine(backups({ keep: 1, time: { hour: 12, zone: 'UTC' } }), 'UTC'), /12:00 PM.*Only the newest/)
})

test('a server up to 3.2 has no schedule to show', () => {
  assert.equal(hasSchedule(backups()), true)
  assert.equal(hasSchedule({ enabled: true, files: [], failure: null } as unknown as Backups), false)
})

test('a small backup is not said to be empty', () => {
  assert.equal(sizeOf(4000), 'under 1 MB')
  assert.equal(sizeOf(2.5e9), '2.5 GB')
})

const used = (over: Partial<UsageGroup>) =>
  ({
    calls: 3,
    failed: 0,
    costUsd: 0.5,
    costUnknownCalls: 0,
    inputTokens: 1,
    outputTokens: 1,
    ms: 1,
    ...over,
  }) as UsageGroup

test('a bill with calls nobody priced says so', () => {
  assert.equal(usageLine(used({})), '3 calls in the last 30 days. They cost $0.50')
  assert.match(usageLine(used({ costUnknownCalls: 2 })), /not counting 2 without a price/)
  assert.equal(usageLine(used({ costUsd: null })), '3 calls in the last 30 days')
  assert.equal(groupCost(used({ costUsd: 0.0012, costUnknownCalls: 1 })), '$0.0012 + 1 unpriced')
})

test('an import of what is already here is not called empty', () => {
  const r = { importer: 'pocket', imported: 0, skipped: 0, failed: 0, spaces: 0, warnings: [] }
  assert.equal(importLine(r), 'That export had nothing to import')
  assert.equal(importLine({ ...r, skipped: 12 }), 'Imported 0 items, skipped 12 already saved')
  assert.equal(importLine({ ...r, spaces: 1 }), 'No new items, 1 space updated')
  assert.equal(importLine({ ...r, imported: 1, failed: 2 }), 'Imported 1 item, 2 failed')
})

test('every platform that can be imported from says how', () => {
  for (const { id } of IMPORT_SOURCES) assert.ok(ABOUT[id]?.brings && ABOUT[id].steps, id)
})
