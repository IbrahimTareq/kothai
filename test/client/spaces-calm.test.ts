import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const src = (p: string) => readFileSync(new URL(`../../apps/web/${p}`, import.meta.url), 'utf8')

// Notes sat in a mosaic cell a third of the card wide, cut mid-word.
test("a space's cover never mixes words with pictures", () => {
  const cover = src('views/Spaces.tsx').match(/function SpaceCover[\s\S]*?\n}\n/)?.[0] ?? ''
  assert.match(cover, /it\.thumb \? \[.*\] : \[\]/)
  const mosaic = cover.slice(cover.indexOf('space-cover"'))
  assert.match(mosaic, /<img/)
  assert.doesNotMatch(mosaic, /tile-excerpt/)
})

// Both open a field that closes when it blurs empty, and Radix hands focus back
// to the menu's trigger as it closes: opened from onSelect, neither would stay.
test("a space's menu opens its fields only once it has closed", () => {
  const actions = src('components/SpaceActions.tsx')
  assert.match(actions, /label: 'New space inside', onSelect: \(\) => \(next\.current = onNewSub\)/)
  assert.match(actions, /label: 'Add a description', onSelect: \(\) => \(next\.current = onDescribe\)/)
  assert.match(actions, /onClosed=\{\(\) => \{\s*next\.current\?\.\(\)/)
})

// `all: unset` on a crumb outranks base.css's :focus-visible ring.
test('a breadcrumb shows the focus ring', () => {
  assert.match(
    src('styles/components/primitives.css'),
    /\.page-trail button:focus-visible\{outline:var\(--focus-ring\)/,
  )
})

// Beside two buttons a phone had room for "S…".
test('on a phone the Spaces buttons go under the title', () => {
  const css = src('styles/foundation/responsive.css')
  assert.match(css, /\.spaces-view \.page-id\{flex-wrap:wrap/)
  assert.match(css, /\.spaces-view \.page-actions\{flex-basis:100%;margin-left:0\}/)
})
