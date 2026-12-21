// With no service connected (a skipped first run, or a library upgraded from
// on-device models), Settings drew three model fields reading "Endpoint did
// not return a model list" under copy saying inference runs on an endpoint.
// The Connection panel already says what to do, so the fields wait for it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = (path: string) => readFileSync(new URL(`../../apps/web/${path}`, import.meta.url), 'utf8')

test('Settings shows a model field only for a role with a service', () => {
  assert.match(src('components/settings/AdvancedAi.tsx'), /\.filter\(role => cfg\.endpoints\[role\]\.configured\)/)
})

test('the usage panel no longer speaks of local model calls', () => {
  assert.doesNotMatch(src('components/settings/UsageSection.tsx'), /local or through an endpoint/)
})
