// Seven tags a save, most on that one save alone, buried the three that say something.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = (p: string) => readFileSync(new URL(`../../apps/web/${p}`, import.meta.url), 'utf8')

test('a save shows a few of its tags, and the rest at a press', () => {
  const tags = src('components/ItemTags.tsx')
  assert.match(tags, /all \? tags : shownTags\(tags\)/)
  assert.match(tags, /aria-label=\{`Show \$\{more\} more`\}/)
})

test('the next save opened starts with its few again', () => {
  assert.match(src('views/Expanded.tsx'), /<ItemTags\s+key=\{item\.id\}/)
})
