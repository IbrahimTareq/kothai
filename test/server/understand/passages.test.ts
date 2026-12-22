// What of an item is searchable: one function decides, for words and meaning.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { passagesFor } from '../../../apps/server/understand/passages.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { replacePassages } from '../../../apps/server/core/db/passages.ts'
import type { Passage } from '../../../apps/server/core/db/passages.ts'
import { add, get, reset, u } from '../../helpers/work.ts'
import { patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { indexed } from '../../helpers/library.ts'

await reset()
const of = (id: string): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  for (const p of passagesFor(get(id)) as Passage[]) out[p.kind] = [...(out[p.kind] ?? []), p.text]
  return out
}

test('the card holds everything a person would recognise the item by', () => {
  const { id } = add({
    title: 'Cheap flights to Lisbon',
    summary: 'A fare alert.',
    siteTitle: 'Fares',
    siteText: 'From 40 euro',
    account: 'flyer',
    tags: ['travel', 'portugal'],
    url: 'https://fares.example/lisbon',
  })
  const { card, ...rest } = of(id)
  assert.equal(card.length, 1)
  for (const s of [
    'Cheap flights to Lisbon',
    'A fare alert.',
    'Fares',
    'From 40 euro',
    'flyer',
    'travel',
    'portugal',
    'https://fares.example/lisbon',
  ])
    assert.ok(card[0].includes(s), s)
  assert.deepEqual(rest, {}, 'and nothing is made for what it does not have')
})

test('the card says nothing twice', () => {
  const { id } = add({ title: 'Same words', siteTitle: 'Same words' })
  assert.equal(of(id).card[0].split('Same words').length, 2)
})

test('the person’s note is its own passage however long the article is', () => {
  const { id } = add({ note: 'remember for mum' })
  setContent(u, id, 'page', 'An article. '.repeat(700))
  patchItem(u, id, { imageText: 'A red door' })
  const got = of(id)
  assert.deepEqual(got.note, ['remember for mum'])
  assert.deepEqual(got.image, ['A red door'])
  assert.ok(got.body.length > 1)
  assert.ok(!got.body.some(t => t.includes('mum')))
})

test('an 8,000-character article is covered to its last sentence, in pieces that overlap', () => {
  const sentences = Array.from({ length: 400 }, (_, i) => `Sentence number ${i} says something about topic ${i * 7}.`)
  const full = `${sentences.join(' ')} The very last sentence names Ouagadougou.`.slice(-8000).trim()
  const { id } = add()
  setContent(u, id, 'page', full)
  const { body } = of(id)
  assert.ok(body.at(-1)?.endsWith('The very last sentence names Ouagadougou.'))
  for (const p of body) {
    assert.ok(p.length <= 1200, `${p.length} characters`)
    assert.match(p, /[.]$/, 'cut at the end of a sentence')
  }
  let covered = 0
  for (const p of body) {
    const at = full.indexOf(p, Math.max(0, covered - 400))
    assert.ok(at !== -1 && at <= covered, 'no gap between one piece and the next')
    covered = at + p.length
  }
  assert.equal(covered, full.length)
})

test('text with no sentence ends, or no spaces, is still cut and still all there', () => {
  for (const unit of ['word ', 'কথা', '漢字', '😀']) {
    const { id } = add()
    const text = `${unit.repeat(1500)}${unit.trim()}${unit.trim()}`
    setContent(u, id, 'page', text)
    const { body } = of(id)
    assert.ok(body.length > 1)
    assert.ok(
      body.every(p => p.length <= 1200 && Buffer.from(p).toString() === p),
      unit,
    )
    assert.ok(text.endsWith(body.at(-1) ?? ''))
  }
})

test('what a person typed is searched like an article', () => {
  const { id } = add({ url: null, title: 'This is a note about myself' })
  setContent(u, id, 'typed', 'This is a note about myself, and my shoe size')
  assert.deepEqual(of(id).body, ['This is a note about myself, and my shoe size'])
})

test('an article is found by its words and never by its Markdown', () => {
  const { id } = add()
  const markdown = [
    '![A red door](/api/v1/files/abc123)',
    'Read [the tide tables](https://harbourmaster.example/tides) before sailing.',
  ].join('\n\n')
  setContent(u, id, 'article', markdown)
  writeWords(u, id)
  assert.deepEqual(indexed('text:files'), [])
  assert.deepEqual(indexed('text:harbourmaster'), [])
  assert.deepEqual(indexed('text:tables'), [id])
  assert.deepEqual(indexed('text:door'), [id])
})

// Only an article is Markdown: what a person typed is searched as they typed it.
test('a link in typed text is searchable by its address', () => {
  const { id } = add({ url: null })
  setContent(u, id, 'typed', '[tides](https://harbourmaster.example)')
  assert.match(of(id).body[0], /harbourmaster/)
})

// Some keyboards write this letter as one character, others as two. Either way
// it looks the same, and a search for it found only its own kind.
test('a letter that can be written two ways is kept in one', () => {
  const one = '\u09df'
  const two = '\u09af\u09bc'
  assert.equal(of(add({ title: `সম${one}` }).id).card[0].includes(`সম${two}`), true)
  assert.equal(of(add({ title: `সম${two}` }).id).card[0].includes(`সম${two}`), true)
  assert.equal(of(add({ note: 'cafe\u0301' }).id).note[0], 'café')
})

test('text that repeats itself is one passage, however often the item is indexed', () => {
  const { id } = add()
  setContent(u, id, 'page', 'a'.repeat(6000))
  const count = () => Number(db().prepare('SELECT count(*) AS n FROM passages WHERE item_id = ?').get(id)?.n)
  replacePassages(u, id, passagesFor(get(id)))
  const first = count()
  replacePassages(u, id, passagesFor(get(id)))
  assert.equal(count(), first)
  assert.equal(of(id).body.filter(t => t.length === 1200).length, 1)
})
