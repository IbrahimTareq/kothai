import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXTRACT_PROMPT, EXTRACT_SCHEMA, normaliseExtraction } from '../../../apps/server/ai/extract.ts'

// What a strict schema makes the model send: every field, null where empty.
const flat = (fields: Record<string, unknown>) => ({
  city: null,
  area: null,
  country: null,
  address: null,
  what: null,
  ingredients: null,
  steps: null,
  year: null,
  director: null,
  author: null,
  brand: null,
  seen_in: 'caption',
  frame: null,
  ...fields,
})

test('normaliseExtraction keeps good items and builds details by kind', () => {
  const out = normaliseExtraction(
    {
      items: [
        flat({
          kind: 'place',
          name: 'Quba Mosque',
          city: 'Madinah',
          area: 'Quba',
          country: 'Saudi Arabia',
          what: 'mosque',
          author: 'nobody',
        }),
        flat({ kind: 'recipe', name: 'Nabidh', ingredients: ['dates', ' water '], steps: ['Soak the dates.'] }),
      ],
      imageText: null,
    },
    0,
  )
  assert.deepEqual(out.items, [
    {
      kind: 'place',
      name: 'Quba Mosque',
      city: 'Madinah',
      details: { area: 'Quba', country: 'Saudi Arabia', what: 'mosque' },
      seenIn: 'caption',
      frame: null,
    },
    {
      kind: 'recipe',
      name: 'Nabidh',
      city: null,
      details: { ingredients: ['dates', 'water'], steps: ['Soak the dates.'] },
      seenIn: 'caption',
      frame: null,
    },
  ])
})

test('it drops unknown kinds, empty names and non-object entries', () => {
  const out = normaliseExtraction(
    {
      items: [
        flat({ kind: 'person', name: 'Someone' }),
        flat({ kind: 'book', name: '  ' }),
        'Grumpy Monkey',
        null,
        flat({ kind: 'book', name: 'Grumpy Monkey', author: 'Suzanne Lang' }),
      ],
    },
    0,
  )
  assert.deepEqual(
    out.items.map(i => i.name),
    ['Grumpy Monkey'],
  )
})

test('a city or country on its own is never a place', () => {
  const out = normaliseExtraction(
    {
      items: [
        flat({ kind: 'place', name: 'Makkah', city: 'Makkah' }),
        flat({ kind: 'place', name: 'china', country: 'China' }),
        flat({ kind: 'place', name: 'Quba Mosque', city: 'Madinah' }),
      ],
    },
    0,
  )
  assert.deepEqual(
    out.items.map(i => i.name),
    ['Quba Mosque'],
  )
})

test('a frame past the last one, or below 1, becomes null', () => {
  const out = normaliseExtraction(
    {
      items: [
        flat({ kind: 'product', name: 'A', seen_in: 'video', frame: 9 }),
        flat({ kind: 'product', name: 'B', seen_in: 'video', frame: 0 }),
        flat({ kind: 'product', name: 'C', seen_in: 'video', frame: 3 }),
      ],
    },
    5,
  )
  assert.deepEqual(
    out.items.map(i => i.frame),
    [null, null, 3],
  )
})

test('the same thing twice is kept once, the first', () => {
  const out = normaliseExtraction(
    {
      items: [
        flat({ kind: 'place', name: 'Café Nour', city: 'Madinah', what: 'café' }),
        flat({ kind: 'place', name: 'CAFE  NOUR', city: 'Madinah', what: 'restaurant' }),
        flat({ kind: 'product', name: 'Cafe Nour' }),
      ],
    },
    0,
  )
  assert.deepEqual(
    out.items.map(i => [i.kind, i.name, i.details.what]),
    [
      ['place', 'Café Nour', 'café'],
      ['product', 'Cafe Nour', undefined],
    ],
  )
})

test('steps not shown stay empty', () => {
  const [recipe] = normaliseExtraction({ items: [flat({ kind: 'recipe', name: 'Khachapuri', steps: [''] })] }, 0).items
  assert.deepEqual(recipe.details.steps, [])
})

test('imageText is trimmed text or null', () => {
  assert.equal(normaliseExtraction({ items: [], imageText: '  KUNAFA  ' }, 0).imageText, 'KUNAFA')
  assert.equal(normaliseExtraction({ items: [], imageText: '   ' }, 0).imageText, null)
  assert.equal(normaliseExtraction({ items: [], imageText: 4 }, 0).imageText, null)
})

test('a non-object answer is no items and null imageText', () => {
  for (const raw of [null, 'oops', 7, []]) assert.deepEqual(normaliseExtraction(raw, 3), { items: [], imageText: null })
})

test('EXTRACT_PROMPT forbids the test’s wrong finds', () => {
  assert.match(EXTRACT_PROMPT, /Mount Fuji/)
  assert.match(EXTRACT_PROMPT, /design/)
  assert.match(EXTRACT_PROMPT, /Makkah/)
  assert.match(EXTRACT_PROMPT, /destination/)
  assert.match(EXTRACT_PROMPT, /RØDE/)
  assert.match(EXTRACT_PROMPT, /brand/)
  assert.match(EXTRACT_PROMPT, /steps only when/i)
  assert.match(EXTRACT_PROMPT, /city or country on its own is never a place/i)
})

test('EXTRACT_SCHEMA is strict: every property required, none extra', () => {
  const item = EXTRACT_SCHEMA.properties.items.items
  assert.equal(EXTRACT_SCHEMA.additionalProperties, false)
  assert.deepEqual(EXTRACT_SCHEMA.required, Object.keys(EXTRACT_SCHEMA.properties))
  assert.equal(item.additionalProperties, false)
  assert.deepEqual(item.required, Object.keys(item.properties))
})
