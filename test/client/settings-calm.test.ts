// What Settings looks like at rest (redesign of 2026-12-24). It had a heading over
// a single row in four places, two sentences to most rows with the second in
// full ink, a red Remove on every key and six "Import…" buttons that imported
// nothing. Source checks, like the rest of test/client.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

const web = new URL('../../apps/web/', import.meta.url)
const src = (path: string) => readFileSync(new URL(path, web), 'utf8')
const sections = readdirSync(new URL('components/settings/', web)).map(f => src(`components/settings/${f}`))

test('a Settings page is one list, with no headings inside it', () => {
  for (const s of [...sections, src('views/Settings.tsx')]) assert.doesNotMatch(s, /recent-h|<h2|SettingsGroup/)
})

test('what a row is set to now is its sentence, not a second line under it', () => {
  assert.match(src('components/settings/AiActivity.tsx'), /desc=\{<span role="status">\{p \? workStatus\(p\)/)
  assert.match(src('components/settings/BackupsRow.tsx'), /desc=\{\s*status && \(\s*<span role="status"/)
})

test('red waits for the confirm, except on Erase', () => {
  assert.doesNotMatch(src('components/settings/AccessSection.tsx'), /<Button[^>]* danger/)
  assert.match(src('views/Settings.tsx'), /question=\{\s*<>\s*This cannot be undone\./)
})

// The result is inside the row, which a drop does not open by itself.
test('a file dropped on a folded import row opens it, so its outcome shows', () => {
  assert.match(
    src('components/settings/ImportSection.tsx'),
    /const acceptFiles = \(files: File\[\]\) => \{\s*setOpen\(true\)/,
  )
})
