import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import type { Backups, Jobs, Key, Settings } from '@kothai/api'

// The phone's file and theme, as plain objects.
const phone = { file: null as string | null, scheme: '' }
Object.assign(globalThis, { phone })
const stub = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true })
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native')
      return stub('export const Appearance = { setColorScheme: s => { globalThis.phone.scheme = s } }')
    if (specifier === 'expo-file-system')
      return stub(`export const Paths = {}
        export class File {
          get exists() { return globalThis.phone.file !== null }
          textSync() { return globalThis.phone.file }
          write(s) { globalThis.phone.file = s }
        }`)
    return next(specifier, context)
  },
})
const { aiLine, backupsLine, keyLine, readingCost } = await import('../../apps/mobile/src/lib/standing.ts')
const { setTheme, theme } = await import('../../apps/mobile/src/lib/appearance.ts')

const settings = {
  endpoint: { configured: true, providerId: 'anthropic', host: null },
  catalogue: [{ id: 'anthropic', label: 'Anthropic' }],
} as unknown as Settings
const jobs = (over: Partial<Jobs>): Jobs => ({
  count: 0,
  waiting: 0,
  running: 0,
  failed: 0,
  estimate: { costUsd: null, minutes: null },
  ...over,
})

test('AI says what needs doing before what it is connected to', () => {
  assert.equal(aiLine(settings, jobs({})), 'Connected to Anthropic')
  assert.equal(aiLine(settings, jobs({ failed: 1, waiting: 2, count: 9 })), '1 save could not be read')
  assert.equal(aiLine(settings, jobs({ waiting: 2, running: 1, count: 9 })), 'Reading 3 saves')
  assert.equal(aiLine(settings, jobs({ count: 1200 })), '1,200 saves not read yet')
  const off = { ...settings, endpoint: { ...settings.endpoint, configured: false } }
  assert.equal(aiLine(off, jobs({ count: 9 })), 'Not connected')
})

test('a key says what it can do and when it was last used', () => {
  const key: Key = { id: 'k', name: 'n', scope: 'save', createdAt: '', lastUsedAt: null }
  assert.equal(keyLine(key), 'Save only, never used')
  const now = Date.parse('2026-12-25T12:00:00.000Z')
  assert.equal(keyLine({ ...key, scope: 'mcp', lastUsedAt: '2026-12-25T09:00:00.000Z' }, now), 'Assistant, used 3h ago')
})

test('reading what was saved without AI says what it costs first', () => {
  assert.match(readingCost(jobs({ count: 40, estimate: { costUsd: 0.31, minutes: 12 } })), /40 saves.*\$0\.31.*12 min/)
  assert.match(readingCost(jobs({ count: 1 })), /1 save .*may charge/)
  const old = jobs({ old: 1872, oldEstimate: { costUsd: 1.04, minutes: 30 } })
  assert.match(readingCost(old, true), /1,872 saves once.*\$1\.04.*30 min/)
})

test('backups say when the last was, or that it failed', () => {
  const now = Date.parse('2026-12-25T12:00:00.000Z')
  const at = '2026-12-25T09:00:00.000Z'
  const kept: Backups = {
    enabled: true,
    every: 'day',
    weekday: 0,
    time: { hour: 3, zone: 'UTC' },
    keep: 5,
    files: [{ name: 'a', kind: 'daily', at, size: 1 }],
    failure: null,
  }
  assert.equal(backupsLine(kept, now), 'Last backup 3h ago')
  assert.equal(backupsLine({ ...kept, enabled: false }, now), 'Automatic backups are off')
  assert.equal(backupsLine({ ...kept, failure: { at, error: 'full' } }, now), 'The last backup failed 3h ago')
})

test('the theme is the phone’s until chosen, and is there the next time the app opens', () => {
  assert.equal(theme(), 'auto')
  setTheme('dark')
  assert.deepEqual([theme(), phone.scheme], ['dark', 'dark'])
  phone.file = 'sepia'
  assert.equal(theme(), 'auto', 'a file it cannot read is no choice')
})
