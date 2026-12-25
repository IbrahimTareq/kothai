import assert from 'node:assert/strict'
import test from 'node:test'
import { chosen, type Filters, flip, NONE, offered, toQuery, whenLabel } from '../../apps/mobile/src/lib/filters.ts'
import { filterIcon, SOURCES, TYPES } from '../../apps/mobile/src/lib/source.ts'

const on: Filters = { types: ['video'], sources: ['tiktok', 'reels'], when: '2025-03', tags: ['tutorial'] }

test('what is on is asked for, and nothing is said of what is not', () => {
  assert.deepEqual(toQuery(NONE), {})
  assert.deepEqual(toQuery(on), { type: 'video', source: 'tiktok,reels', when: '2025-03', tag: 'tutorial' })
})

test('each one that is on has a pill, which takes only itself off', () => {
  const pills = chosen(on)
  assert.deepEqual(
    pills.map(p => p.label),
    ['Videos', 'TikTok', 'Reels', 'Mar 2025', '#tutorial'],
  )
  assert.deepEqual(pills[1].without, { ...on, sources: ['reels'] })
  assert.deepEqual(pills[3].without, { ...on, when: null })
  assert.equal(chosen(NONE).length, 0)
})

test('a press turns a choice on, and off again', () => {
  const more = flip(on, 'tags', 'diy')
  assert.deepEqual(more.tags, ['tutorial', 'diy'])
  assert.deepEqual(flip(more, 'tags', 'diy'), on)
})

test('only what there are saves for is offered, but one that is on can always be turned off', () => {
  assert.deepEqual(offered({ reels: 3, tiktok: 0, smell: 1, github: 2 }, ['tiktok'], SOURCES), [
    'reels',
    'tiktok',
    'github',
    'smell',
  ])
})

test('a year, or a month of it', () => {
  assert.deepEqual([whenLabel('2025'), whenLabel('2025-12')], ['2025', 'Dec 2025'])
})

test('every kind and source has an icon, and one from a newer server does without', () => {
  for (const { key } of [...TYPES, ...SOURCES]) assert.ok(filterIcon(key), key)
  assert.equal(filterIcon('smell'), undefined)
})
