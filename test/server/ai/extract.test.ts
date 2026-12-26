import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXTRACT_PROMPT, EXTRACT_SCHEMA, normaliseExtraction } from '../../../apps/server/ai/extract.ts'

// What a strict schema makes the model send: every field, null where empty.
const flat = (fields: Record<string, unknown>) => ({
  city: null,
  area: null,
  region: null,
  country: null,
  address: null,
  what: null,
  ingredients: null,
  steps: null,
  year: null,
  director: null,
  author: null,
  brand: null,
  url: null,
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
          region: 'Madinah Province',
          country: 'Saudi Arabia',
          what: 'mosque',
          author: 'nobody',
        }),
        flat({ kind: 'recipe', name: 'Nabidh', ingredients: ['dates', ' water '], steps: ['Soak the dates.'] }),
      ],
      imageText: null,
    },
    [],
  )
  assert.deepEqual(out.items, [
    {
      kind: 'place',
      name: 'Quba Mosque',
      city: 'Madinah',
      details: { area: 'Quba', region: 'Madinah Province', country: 'Saudi Arabia', what: 'mosque' },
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
    [],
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
        flat({ kind: 'place', name: 'Victoria', region: 'Victoria', country: 'Australia' }),
        flat({ kind: 'place', name: 'Quba Mosque', city: 'Madinah' }),
      ],
    },
    [],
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
    [1, 2, 3, 4, 5],
  )
  assert.deepEqual(
    out.items.map(i => i.frame),
    [null, null, 3],
  )
})

test('a frame that was not sent becomes null', () => {
  const out = normaliseExtraction(
    {
      items: [
        flat({ kind: 'product', name: 'A', seen_in: 'video', frame: 3 }),
        flat({ kind: 'product', name: 'B', seen_in: 'video', frame: 4 }),
      ],
    },
    [2, 4, 6],
  )
  assert.deepEqual(
    out.items.map(i => i.frame),
    [null, 4],
  )
})

test('only a find seen in the video keeps a frame', () => {
  const out = normaliseExtraction(
    {
      items: [
        flat({ kind: 'product', name: 'A', seen_in: 'caption', frame: 2 }),
        flat({ kind: 'product', name: 'B', seen_in: 'pictures', frame: 2 }),
        flat({ kind: 'product', name: 'C', seen_in: 'video', frame: 2 }),
      ],
    },
    [1, 2],
  )
  assert.deepEqual(
    out.items.map(i => i.frame),
    [null, null, 2],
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
    [],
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
  const [recipe] = normaliseExtraction({ items: [flat({ kind: 'recipe', name: 'Khachapuri', steps: [''] })] }, []).items
  assert.deepEqual(recipe.details.steps, [])
})

test('imageText is trimmed text or null', () => {
  assert.equal(normaliseExtraction({ items: [], imageText: '  KUNAFA  ' }, []).imageText, 'KUNAFA')
  assert.equal(normaliseExtraction({ items: [], imageText: '   ' }, []).imageText, null)
  assert.equal(normaliseExtraction({ items: [], imageText: 4 }, []).imageText, null)
})

test('a non-object answer is no items and null imageText', () => {
  for (const raw of [null, 'oops', 7, []])
    assert.deepEqual(normaliseExtraction(raw, [1, 2, 3]), { items: [], imageText: null })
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

test('EXTRACT_PROMPT forbids the check set’s wrong finds and names its misses', () => {
  assert.match(EXTRACT_PROMPT, /merely visible is not listed/)
  assert.match(EXTRACT_PROMPT, /slogan/)
  assert.match(EXTRACT_PROMPT, /hadith collection/)
  assert.match(EXTRACT_PROMPT, /Hashtags count as naming/)
  assert.match(EXTRACT_PROMPT, /Where a place is comes from the whole post/)
  assert.match(EXTRACT_PROMPT, /every numbered entry is a place/)
})

// Given a long ledger, the model answered "a table of supplier names with codes
// and dollar amounts", and none of its text could be searched for.
test('EXTRACT_PROMPT asks for every line of a text-heavy picture, not a summary', () => {
  assert.match(EXTRACT_PROMPT, /all the text visible/)
  assert.match(EXTRACT_PROMPT, /never sum it up/)
})

// Without json_schema, the prompt is the only contract: a model never told the
// shape answered in prose, which read as nothing found.
test('EXTRACT_PROMPT asks for JSON only, in the schema’s shape', () => {
  assert.match(EXTRACT_PROMPT, /Return JSON only/)
  const shape = EXTRACT_PROMPT.slice(EXTRACT_PROMPT.indexOf('{"items"'))
  const example = JSON.parse(shape.slice(0, shape.indexOf('}]') + '}],"imageText":null}'.length))
  assert.deepEqual(Object.keys(example), Object.keys(EXTRACT_SCHEMA.properties))
  assert.deepEqual(Object.keys(example.items[0]), Object.keys(EXTRACT_SCHEMA.properties.items.items.properties))
  assert.match(EXTRACT_PROMPT, /"kind" is one of place, recipe, film, book, product/)
})

test('EXTRACT_PROMPT gives ingredients and steps as an empty list, never null', () => {
  assert.match(EXTRACT_PROMPT, /apart from ingredients and steps, which are an empty list/)
})

test('EXTRACT_SCHEMA is strict: every property required, none extra', () => {
  const item = EXTRACT_SCHEMA.properties.items.items
  assert.equal(EXTRACT_SCHEMA.additionalProperties, false)
  assert.deepEqual(EXTRACT_SCHEMA.required, Object.keys(EXTRACT_SCHEMA.properties))
  assert.equal(item.additionalProperties, false)
  assert.deepEqual(item.required, Object.keys(item.properties))
})

test('a link keeps an address the post shows, and never one the model worked out', () => {
  const link = (name: string, url: string | null) => flat({ kind: 'link', name, url, what: 'a tool', brand: 'x' })
  const { items } = normaliseExtraction(
    {
      items: [
        link('awesome-selfhosted-picks', 'https://github.com/Kalypsokichu-code/awesome-selfhosted-picks'),
        link('Passbolt', 'https://www.passbolt.com'),
        link('Cap.so', 'https://cap.so/'),
        link('Umami', 'umami.is'),
        link('Bad', 'javascript:alert(1)'),
      ],
      imageText: 'Cap.so  Open-source Loom alternative. See www.umami.is for more',
    },
    [],
    'Link : https://github.com/Kalypsokichu-code/awesome-selfhosted-picks',
  )
  assert.deepEqual(
    items.map(i => i.details.url),
    [
      'https://github.com/Kalypsokichu-code/awesome-selfhosted-picks',
      undefined,
      'https://cap.so/',
      'https://umami.is/',
      undefined,
    ],
  )
  assert.equal(items[1].details.what, 'a tool')
})
