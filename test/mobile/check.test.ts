import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type ServerStatus, updateLine, versionGap } from '../../apps/mobile/src/lib/check.ts'

const app = { speaks: 2, oldestServer: 1 }
test('a server one API number behind still works', () =>
  assert.equal(versionGap({ apiVersion: 1, minClientVersion: 1 }, app), null))
test('a server below the oldest this app works with must update', () =>
  assert.equal(versionGap({ apiVersion: 1, minClientVersion: 1 }, { speaks: 3, oldestServer: 2 }), 'update-server'))
test('a server that needs a newer app says so', () =>
  assert.equal(versionGap({ apiVersion: 3, minClientVersion: 3 }, app), 'update-app'))
test('only a version mismatch puts a line over the library', () => {
  for (const kind of ['unreachable', 'not-kothai', 'needs-https'] as const)
    assert.equal(updateLine({ kind, detail: '' } as ServerStatus), null)
  assert.equal(updateLine({ kind: 'ok', apiVersion: 1, signIn: [] }), null)
  assert.deepEqual(updateLine({ kind: 'update-app', detail: '' }), {
    text: 'Update this app',
    url: 'https://getkothai.com/docs/running-it/phone/',
  })
  assert.deepEqual(updateLine({ kind: 'update-server', detail: '' }), {
    text: 'Update Kothai on your server',
    url: 'https://getkothai.com/docs/running-it/backups/#upgrading',
  })
})
