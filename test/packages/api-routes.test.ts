// The client and the router are two lists of the same addresses. Every method is
// called here and looked up in the server's own table, so a route renamed on one
// side only fails a test instead of a screen.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient } from '@kothai/api'
import { match } from '../../apps/server/routes/match.ts'
import { routes } from '../../apps/server/router.ts'

const sent: { method: string; path: string; type: string | null }[] = []
const fetch = (async (url: string, init?: RequestInit) => {
  sent.push({
    method: init?.method ?? 'GET',
    path: new URL(url).pathname,
    type: new Headers(init?.headers).get('content-type'),
  })
  return new Response('{}')
}) as typeof globalThis.fetch
const api = createClient({ baseUrl: 'http://h', fetch })

const endpoint = { baseUrl: 'http://x' }
const calls: Record<Exclude<keyof typeof api, 'links'>, () => Promise<unknown>> = {
  info: () => api.info(),
  notes: () => api.notes(),
  spaces: () => api.spaces(),
  changes: () => api.changes(),
  save: () => api.save({ url: 'https://x.test' }),
  status: () => api.status(),
  settings: () => api.settings(),
  saveSettings: () => api.saveSettings({ models: {} }),
  setup: () => api.setup({ skip: true }),
  connectAi: () => api.connectAi({ endpoint }),
  disconnectAi: () => api.disconnectAi(),
  testAi: () => api.testAi(endpoint),
  telegram: () => api.telegram(),
  connectTelegram: () => api.connectTelegram('t'),
  disconnectTelegram: () => api.disconnectTelegram(),
  captureToken: () => api.captureToken(),
  createCaptureToken: () => api.createCaptureToken(),
  revokeCaptureToken: () => api.revokeCaptureToken(),
  usage: () => api.usage(),
  jobs: () => api.jobs(),
  retryJobs: () => api.retryJobs(),
  prioritizeJobs: () => api.prioritizeJobs([]),
  relabelAll: () => api.relabelAll(),
  readSaved: () => api.readSaved(),
  importFiles: () => api.importFiles({ files: [] }),
  backups: () => api.backups(),
  setBackups: () => api.setBackups(true),
  restore: () => api.restore(new Blob(['x'])),
  wipe: () => api.wipe('DELETE'),
}

test('every method of the client reaches a route of its own', async () => {
  assert.deepEqual(Object.keys(api).sort(), [...Object.keys(calls), 'links'].sort())
  for (const run of Object.values(calls)) await run()
  // info answers before the gate, so it is not in the table.
  const lost = sent.filter(s => s.path !== '/api/v1/info' && !found(s.method, s.path))
  assert.deepEqual(lost, [])
  const seen = sent.map(s => `${s.method} ${s.path}`)
  assert.equal(new Set(seen).size, seen.length, 'two methods that do the same')
})

const found = (method: string, path: string) => {
  const m = match(routes, method, path)
  return m !== null && m !== 'method'
}

test('the plain links are routes too', () => {
  for (const link of [api.links.export, api.links.backupNow, api.links.backup('a b.tar.gz')])
    assert.ok(found('GET', new URL(link).pathname), link)
})

// The server refuses a change without it: see the content types in routes/auth.ts.
test('every change names a content type a browser must ask about first', () => {
  const bare = sent.filter(
    s => s.method !== 'GET' && !['application/json', 'application/octet-stream'].includes(s.type ?? ''),
  )
  assert.deepEqual(bare, [])
})
