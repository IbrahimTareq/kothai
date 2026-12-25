// What Ask puts in front of the answer model, from what a search found. What
// the search finds is test/server/find/search.test.ts.
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { answerUserPrompt } from '../../../apps/server/ai/prompts.ts'
import { answerContext } from '../../../apps/server/find/ask.ts'
import { search } from '../../../apps/server/find/search.ts'
import { addHighlight } from '../../../apps/server/core/db/annotations.ts'
import { patchItem, setContent } from '../../../apps/server/core/db/items.ts'
import { writeWords } from '../../../apps/server/understand/words.ts'
import { fresh, save, u } from '../../helpers/library.ts'

beforeEach(fresh)

const byWords = (q: string) => answerContext(u, search({ userId: u, text: q, use: 'ask', meaning: null, top: 10 }))
const texts = (found: { passages: { text: string }[] }[]) => found.flatMap(f => f.passages.map(p => p.text))

// ---- what the model is given ----------------------------------------------------

const sentence = (i: number) => `Sentence number ${i} is about something dull and long enough to take up room. `
const ARTICLE = Array.from({ length: 100 }, (_, i) => sentence(i)).join('')

test('a question about the end of a long article is given the end of it', () => {
  save({ id: 'long', title: 'Long read', content: `${ARTICLE}In the end the prize went to Ouagadougou.` })
  const [found] = byWords('the prize in Ouagadougou?')
  assert.equal(found.item.id, 'long')
  assert.match(found.passages[0].text, /the prize went to Ouagadougou\.$/)
  assert.equal(found.passages[0].kind, 'body')
})

test('three passages of one item at most, the best ones, in the order they are read', () => {
  save({
    id: 'long',
    title: 'Dull sentence',
    summary: 'Sentences.',
    content: `${ARTICLE}Only here: a zebra in a sentence.`,
  })
  const [{ passages }] = byWords('zebra sentence')
  assert.equal(passages.length, 3)
  assert.match(passages[2].text, /zebra/)
})

// A label or an edit writes the card and the note again, after the article.
test('on a tie the card and the person’s note come before the article', () => {
  const { id } = save({ title: 'Baking', summary: 'Bread.', content: ARTICLE.replaceAll('dull', 'sourdough') })
  patchItem(u, id, { title: 'Sourdough', note: 'my sourdough: use the blue jar' })
  writeWords(u, id)
  assert.deepEqual(
    byWords('sourdough')[0].passages.map(p => p.kind),
    ['card', 'note', 'body'],
  )
})

test('12,000 characters at most, and every item that is a source has something to show for it', () => {
  for (let i = 0; i < 12; i++) save({ title: `Zebra ${i}`, note: `zebra ${'🦓 '.repeat(1300)}` })
  const found = byWords('zebra')
  const all = texts(found)
  assert.ok(all.join('').length <= 12_000)
  assert.ok(all.join('').length > 10_000, 'and the room there is gets used')
  assert.ok(found.every(f => f.passages.length))
  // Half an emoji is not valid text, and one once took a whole answer down with
  // "formatPrompt: Invalid input format".
  for (const t of all) assert.equal(Buffer.from(t).toString(), t)
})

test('long items do not crowd out the rest: each further passage waits its turn', () => {
  for (let i = 0; i < 10; i++) save({ title: `Article ${i}`, content: ARTICLE.replaceAll('dull', 'zebra') })
  const found = byWords('zebra')
  assert.deepEqual(
    found.map(f => f.passages.length),
    [3, 2, 2, 2, 1, 1],
  )
})

// The numbers the answer cites: one per passage, the way the prompt lists them.
test('every passage the model is shown has its own number, in the order it is shown', () => {
  for (let i = 0; i < 3; i++) save({ title: `Article ${i}`, content: ARTICLE.replaceAll('dull', 'zebra') })
  const found = byWords('zebra')
  const shown = found.flatMap(f => f.passages.map(p => p.n))
  assert.deepEqual(
    shown,
    shown.map((_, i) => i + 1),
  )
  assert.ok(found.every(f => f.passages.every(p => typeof p.id === 'number')))
})

// The model is not shown a card that says nothing past its item's title and
// address (ai/prompts.ts), so a number for it would be one no answer can cite.
test('a passage with nothing past the title and address gets no number, and its item is still shown', () => {
  save({ id: 'lamp', title: 'Zebra lamp', url: 'https://x/lamp' })
  save({ id: 'rug', title: 'Rug', note: 'a zebra rug for the hall' })
  const found = byWords('zebra')
  assert.deepEqual(found.find(f => f.item.id === 'lamp')?.passages, [])
  assert.deepEqual(
    found.flatMap(f => f.passages.map(p => p.n)),
    [1],
  )
})

// Eval: a short note whose text is its title lost its only citable passage, and
// note citations went from 3 of 5 to none.
test('a note whose whole text is its title gets the one numbered line', () => {
  save({ id: 'short', title: 'Zebra crossing at five', note: 'Zebra crossing at five' })
  const found = byWords('zebra')
  assert.deepEqual(
    found.flatMap(f => f.passages.map(p => [p.n, p.kind])),
    [[1, 'note']],
  )
  assert.deepEqual(lines(found), ["[1] The person's own note: Zebra crossing at five"])
})

const lines = (found: ReturnType<typeof byWords>) =>
  answerUserPrompt({ question: 'when?', contextNotes: found.map(f => ({ ...f.item, passages: f.passages })) })
    .split('\n')
    .filter(line => line.startsWith('['))

test('a note that says more than its title does not repeat the title', () => {
  save({ title: 'Zebra crossing', note: 'Zebra crossing\nat five' })
  assert.deepEqual(lines(byWords('zebra')), ["[1] The person's own note: at five"])
})

test('a highlight of nothing but the title keeps its words and its number', () => {
  const { id } = save({ title: 'Zebra crossing' })
  setContent(u, id, 'article', 'Zebra crossing')
  assert.equal(typeof addHighlight(u, id, 0, 'Zebra crossing'.length), 'object')
  writeWords(u, id)
  assert.deepEqual(lines(byWords('zebra')), ["[1] The person's own highlight: Zebra crossing"])
})
