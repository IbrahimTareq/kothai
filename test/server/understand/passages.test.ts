// What of an item is searchable: one function decides, for words and meaning.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { foundText, passagesFor } from '../../../apps/server/understand/passages.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { dropFoundPassages, passagesOf, replacePassages } from '../../../apps/server/core/db/passages.ts'
import { replaceFound } from '../../../apps/server/core/db/found.ts'
import type { Found, NewFound } from '../../../apps/server/core/db/found.ts'
import { addHighlight, removeHighlight } from '../../../apps/server/core/db/annotations.ts'
import { readPassages } from '../../../apps/server/core/db/search.ts'
import { plainText } from '@kothai/api/markdown'
import { timeAt, transcriptOf } from '@kothai/api/transcript'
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

const pieces = (id: string) => passagesFor(get(id)).filter(p => p.kind === 'body')
const lines = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `Sentence number ${from + i} says something of its own.`).join(' ')

test('each body piece knows where it starts in the stored text', () => {
  const { id } = add()
  // The leading blank lines are part of the stored text, so they count.
  const stored = `\n\n  ${lines(0, 70)}`.slice(0, 3000)
  setContent(u, id, 'page', stored)
  const body = pieces(id)
  assert.ok(body.length > 2)
  for (const p of body) assert.ok(stored.slice(p.at).startsWith(p.text.slice(0, 40)), p.text.slice(0, 40))
})

test('an article piece’s at points into the Markdown, and its text is plain', () => {
  const { id } = add()
  const markdown = [0, 1, 2, 3, 4, 5]
    .map(
      n => `## Heading ${n}\n\n**Bold ${n}** opens [a link](https://x.example/${n}). ${lines(n * 100, n * 100 + 12)}`,
    )
    .join('\n\n')
  setContent(u, id, 'article', markdown)
  const body = pieces(id)
  assert.ok(body.length > 2)
  for (const p of body) {
    assert.doesNotMatch(p.text, /\*\*|\]\(|##/)
    const first = p.text.split('\n')[0]
    assert.ok(plainText(markdown.slice(p.at)).startsWith(first), first)
    assert.match(markdown.slice(p.at), /^(## |\*\*Bold)/)
  }
})

test('an article is cut at block boundaries', () => {
  const { id } = add()
  const paragraphs = Array.from({ length: 12 }, (_, n) => lines(n * 100, n * 100 + 6))
  // Alone longer than a piece, so it has to be cut inside.
  const long = lines(5000, 5060)
  const markdown = [...paragraphs.slice(0, 6), long, ...paragraphs.slice(6)].join('\n\n')
  setContent(u, id, 'article', markdown)
  const body = pieces(id)
  const starts = [...paragraphs, long].map(p => markdown.indexOf(p))
  for (const p of body) {
    assert.ok(p.text.length <= 1200, `${p.text.length} characters`)
    assert.ok(starts.includes(p.at as number), `starts mid-paragraph: ${p.text.slice(0, 40)}`)
    if (p.at !== markdown.indexOf(long)) assert.ok(paragraphs.some(q => p.text.startsWith(q)))
  }
  assert.ok(body.filter(p => p.at === markdown.indexOf(long)).length > 1)
  for (const q of paragraphs)
    assert.ok(
      body.some(p => p.text.includes(q)),
      'and every paragraph is whole in one',
    )
})

// A heading left at the end of one piece was cut off from what it heads.
test('a short block that ends one piece opens the next as well', () => {
  const { id } = add()
  const markdown = [lines(0, 22), '## The tides', lines(100, 122)].join('\n\n')
  setContent(u, id, 'article', markdown)
  const [first, second] = pieces(id)
  assert.ok(first.text.endsWith('The tides'))
  assert.ok(second.text.startsWith('The tides\n\nSentence number 100 '))
  assert.equal(second.at, markdown.indexOf('## The tides'))
})

// A blank line inside a fence ends no block: the second half was read as prose,
// and code lost the characters that are Markdown outside one.
test('a fenced block with a blank line in it is read as code to its end', () => {
  const { id } = add()
  setContent(u, id, 'article', '> ```\n> a = 1\n\n> b = **kwargs\n> ```\n\n```\nc = 2\n\nd = `e`\n```')
  const text = pieces(id)
    .map(p => p.text)
    .join('\n')
  assert.match(text, /\*\*kwargs/)
  assert.match(text, /d = `e`/)
  assert.doesNotMatch(text, /```/)
})

test('a ~~~ fence with a blank line inside stays one block, its code whole', () => {
  const { id } = add()
  setContent(u, id, 'article', '~~~\na = 1\n\n**b** = `c`\n~~~')
  assert.deepEqual(
    pieces(id).map(p => p.text),
    ['a = 1\n\n**b** = `c`'],
  )
})

// Each block is read on its own. Cut anywhere but where plainText, reading the
// whole, is outside a fence, code loses its opening line or prose is taken for
// code.
test('an article read block by block says what it says read whole', () => {
  const said = (text: string) => text.split('\n').filter(line => line.trim())
  for (const markdown of [
    '```\n```js\n\n**a**\n```',
    '````\n~~~\n\n**a**\n````',
    '~~~ scene break ~~~\n\n```\nb = 1\n\n**c**\n```',
    '  ~~~py\n**a**\n\n`b`\n  ~~~~',
    '> ~~~\n> **a**\n>\n> `b`\n> ~~~',
    '> ```\nout of the quote\n```\n**a**\n\n`b`\n```',
  ]) {
    const { id } = add()
    setContent(u, id, 'article', markdown)
    const read = pieces(id).map(p => p.text)
    assert.deepEqual(said(read.join('\n')), said(plainText(markdown)), markdown)
  }
})

test('a passage whose text is unchanged keeps its id when its offset moves', () => {
  const { id } = add()
  const kept = lines(100, 122)
  const stored = () =>
    db().prepare("SELECT id, at FROM passages WHERE item_id = ? AND text LIKE 'Sentence number 100 %'").get(id) as {
      id: number
      at: number
    }
  setContent(u, id, 'article', kept)
  writeWords(u, id)
  const before = stored()
  assert.equal(before.at, 0)
  setContent(u, id, 'article', `${lines(0, 22)}\n\n${kept}`)
  replacePassages(u, id, passagesFor(get(id)))
  const after = stored()
  assert.equal(after.id, before.id)
  assert.equal(after.at, lines(0, 22).length + 2)
  const read = readPassages(u, [after.id]).get(after.id)
  assert.deepEqual([read?.at, read?.page], [after.at, null])
})

test('a page is written, read and moved with its passage', () => {
  const { id } = add()
  const read = () => {
    const row = db().prepare('SELECT id FROM passages WHERE item_id = ?').get(id)
    const n = Number(row?.id)
    const got = readPassages(u, [n]).get(n)
    return [n, got?.page, got?.at]
  }
  replacePassages(u, id, [{ kind: 'body', text: 'spoken', page: 2, at: 5 }])
  const [first, ...was] = read()
  assert.deepEqual(was, [2, 5])
  replacePassages(u, id, [{ kind: 'body', text: 'spoken', page: 3, at: 9 }])
  assert.deepEqual(read(), [first, 3, 9])
})

test('card, note and image passages have no at', () => {
  const { id } = add({ title: 'A title', note: 'a note' })
  setContent(u, id, 'page', 'A body.')
  patchItem(u, id, { imageText: 'A red door' })
  assert.deepEqual(
    passagesFor(get(id)).map(p => [p.kind, p.at]),
    [
      ['card', undefined],
      ['note', undefined],
      ['image', undefined],
      ['body', 0],
    ],
  )
})

test('each piece of a PDF’s text has its page, and none spans two', () => {
  const { id } = add()
  // A blank third page still counts: the fourth is page 4.
  const leaves = [lines(0, 3), `  ${lines(100, 160)}`, '', lines(200, 203)]
  const stored = leaves.join('\f')
  setContent(u, id, 'file', stored)
  const body = pieces(id)
  assert.ok(body.filter(p => p.page === 2).length > 1)
  assert.deepEqual([...new Set(body.map(p => p.page))], [1, 2, 4])
  for (const p of body) {
    assert.doesNotMatch(p.text, /\f/)
    assert.equal(stored.slice(p.at, (p.at ?? 0) + p.text.length), p.text)
    assert.equal(p.page, stored.slice(0, p.at).split('\f').length)
  }
})

test('PDF text saved before pages has no page and still searches', () => {
  const { id } = add()
  setContent(u, id, 'file', 'the old reader\njoined marmalade pages with line breaks')
  writeWords(u, id)
  assert.deepEqual(
    pieces(id).map(p => [p.page, p.at]),
    [[undefined, 0]],
  )
  assert.deepEqual(indexed('text:marmalade'), [id])
})

const highlightsOf = (id: string) => passagesFor(get(id)).filter(p => p.kind === 'highlight')
const highlightRows = (id: string) =>
  db().prepare("SELECT id, text, at, page FROM passages WHERE item_id = ? AND kind = 'highlight'").all(id)
const mark = (id: string, stored: string, quote: string, from = 0) => {
  const start = stored.indexOf(quote, from)
  const made = addHighlight(u, id, start, start + quote.length)
  assert.ok(typeof made === 'object', String(made))
  return made
}

// After the note and before the rest: Ask reads an item's passages in this order.
test('a highlight is a passage of its own, at its start', () => {
  const { id } = add({ note: 'for the trip' })
  const stored = 'Before sailing, read **the tide tables** twice.'
  setContent(u, id, 'article', stored)
  patchItem(u, id, { imageText: 'A red door' })
  mark(id, stored, '**the tide tables**')
  assert.deepEqual(highlightsOf(id), [
    { kind: 'highlight', text: 'the tide tables', at: stored.indexOf('**'), page: undefined },
  ])
  assert.deepEqual(
    passagesFor(get(id)).map(p => p.kind),
    ['card', 'note', 'highlight', 'image', 'body'],
  )
})

// A quote is a raw slice of the Markdown: one starting on a link's first word
// held its address, and a search for the host found the highlight.
test('a highlight off a link’s edge is the words seen, without the address', () => {
  const { id } = add()
  const stored = 'See [the words](https://harbour.example/x) and more'
  setContent(u, id, 'article', stored)
  mark(id, stored, stored.slice(stored.indexOf('the')))
  assert.deepEqual(
    highlightsOf(id).map(p => p.text),
    ['the words and more'],
  )
  writeWords(u, id)
  assert.deepEqual(indexed('text:harbour'), [])
})

// A PDF's text is not Markdown: its quote keeps what an article's would lose.
test('a PDF highlight is its quote as it is, on its page', () => {
  const { id } = add()
  const stored = 'first page\fthen **kwargs** are passed on'
  setContent(u, id, 'file', stored)
  mark(id, stored, '**kwargs**')
  assert.deepEqual(highlightsOf(id), [{ kind: 'highlight', text: '**kwargs**', at: stored.indexOf('**'), page: 2 }])
})

test('an unanchored highlight is still a passage, with no at', () => {
  const { id } = add()
  setContent(u, id, 'article', 'The ferry leaves at dawn.')
  mark(id, 'The ferry leaves at dawn.', 'leaves at dawn')
  setContent(u, id, 'article', 'The page says something else now.')
  assert.deepEqual(highlightsOf(id), [{ kind: 'highlight', text: 'leaves at dawn', at: undefined, page: undefined }])
})

test('two highlights with the same words share a passage until both go', () => {
  const { id } = add()
  const stored = 'high water, and later high water again'
  setContent(u, id, 'article', stored)
  const first = mark(id, stored, 'high water')
  const second = mark(id, stored, 'high water', 20)
  writeWords(u, id)
  assert.equal(highlightRows(id).length, 1)
  removeHighlight(u, id, first.id)
  writeWords(u, id)
  assert.equal(highlightRows(id).length, 1)
  removeHighlight(u, id, second.id)
  writeWords(u, id)
  assert.equal(highlightRows(id).length, 0)
})

// The unanchored one sorts last, and won: a citation of the words opened nowhere
// though one highlight still knew where they were.
test('a highlight whose words are gone does not take the place from one that has it', () => {
  const { id } = add()
  const stored = 'high water, and later high water again'
  setContent(u, id, 'article', stored)
  mark(id, stored, 'high water')
  mark(id, stored, 'high water', 20)
  db().prepare('UPDATE annotations SET start = NULL, "end" = NULL WHERE item_id = ? AND start > 0').run(id)
  assert.deepEqual(highlightsOf(id), [{ kind: 'highlight', text: 'high water', at: 0, page: undefined }])
})

test('a moved highlight’s passage takes its new at', () => {
  const { id } = add()
  setContent(u, id, 'article', 'The ferry leaves at dawn.')
  mark(id, 'The ferry leaves at dawn.', 'leaves at dawn')
  writeWords(u, id)
  const [before] = highlightRows(id)
  assert.equal(before.at, 10)
  setContent(u, id, 'article', 'A new opening.\n\nThe ferry leaves at dawn.')
  writeWords(u, id)
  assert.deepEqual({ ...highlightRows(id)[0] }, { ...before, at: 26 })
})

test('key points are in the card passage', () => {
  const { id } = add({ title: 'Tides', summary: 'About the harbour.' })
  db().prepare('UPDATE items SET points = ? WHERE id = ?').run('Check the tables\nSail at high water', id)
  assert.ok(of(id).card[0].includes('About the harbour.\nCheck the tables\nSail at high water'))
})

test('a keyword search finds an item by the words of its highlight', () => {
  const { id } = add({ title: 'Untitled' })
  const stored = 'The quartermaster counted the barrels.'
  setContent(u, id, 'article', stored)
  mark(id, stored, 'quartermaster')
  writeWords(u, id)
  // Its body says the word too, so ask which kind of passage holds it.
  const kinds = db()
    .prepare(
      `SELECT p.kind FROM passage_words w JOIN passages p ON p.id = w.rowid
         WHERE passage_words MATCH 'text:quartermaster' AND p.item_id = ? ORDER BY p.pos`,
    )
    .all(id)
    .map(r => r.kind)
  assert.deepEqual(kinds, ['highlight', 'body'])
  assert.ok(indexed('text:quartermaster').includes(id))
})

// A find as foundText reads it: the rest of its row says nothing of it.
const find = (f: Pick<NewFound, 'kind' | 'name'> & Partial<NewFound>): Found => ({
  id: 1,
  pos: 0,
  city: null,
  details: {},
  seenIn: 'caption',
  frameAt: null,
  frameFile: null,
  ...f,
})
const PLACE: NewFound = {
  kind: 'place',
  name: 'Pushing Coffee',
  city: 'Shanghai',
  details: { what: 'café', area: "Jing'an", country: 'China' },
  seenIn: 'caption',
  frameAt: null,
  frameFile: null,
}
const RECIPE: NewFound = {
  ...PLACE,
  kind: 'recipe',
  name: 'Nabidh (date water)',
  city: null,
  details: { ingredients: ['7 dates', '1 litre water'], steps: ['Soak the dates overnight.'] },
}

test('a find is said as a line a person would search for', () => {
  assert.equal(foundText(find(PLACE)), "Place: Pushing Coffee — café, Jing'an, Shanghai, China")
  const ride = { ...PLACE, name: 'Cobden', city: null, details: { region: 'Victoria', country: 'Australia' } }
  assert.equal(foundText(find(ride)), 'Place: Cobden — Victoria, Australia')
  assert.equal(
    foundText(find(RECIPE)),
    'Recipe: Nabidh (date water)\nIngredients: 7 dates; 1 litre water\nSteps: Soak the dates overnight.',
  )
  assert.equal(
    foundText(find({ ...RECIPE, details: { ingredients: ['7 dates', '1 litre water'] } })),
    'Recipe: Nabidh (date water)\nIngredients: 7 dates; 1 litre water',
  )
  assert.equal(
    foundText(find({ kind: 'book', name: 'Grumpy Monkey', details: { author: 'Suzanne Lang' } })),
    'Book: Grumpy Monkey by Suzanne Lang',
  )
  assert.equal(
    foundText(find({ kind: 'film', name: 'Arrival', details: { year: '2016', director: 'Denis Villeneuve' } })),
    'Film: Arrival (2016), Denis Villeneuve',
  )
  assert.equal(
    foundText(find({ kind: 'product', name: 'Moon litter box', details: { brand: 'Petkit', what: 'litter box' } })),
    'Product: Moon litter box — Petkit, litter box',
  )
  assert.equal(foundText(find({ kind: 'place', name: 'Al Baik' })), 'Place: Al Baik')
})

const foundPassages = (id: string) =>
  db()
    .prepare("SELECT found_id FROM passages WHERE item_id = ? AND kind = 'found' ORDER BY pos")
    .all(id)
    .map(r => Number(r.found_id))

test('each live find is one found passage, with its found_id', () => {
  const { id } = add({ title: 'Shanghai coffee' })
  const finds = replaceFound(u, id, [PLACE, RECIPE])
  writeWords(u, id)
  assert.deepEqual(
    foundPassages(id),
    finds.map(f => f.id),
  )
  assert.ok(indexed('text:pushing').includes(id))
})

test('a removed find has no passage, and no words in the index', () => {
  const { id } = add({ title: 'Shanghai coffee' })
  const [place, recipe] = replaceFound(u, id, [PLACE, RECIPE])
  writeWords(u, id)
  db().prepare('UPDATE found SET removed_at = ? WHERE id = ?').run(new Date().toISOString(), place.id)
  writeWords(u, id)
  assert.deepEqual(foundPassages(id), [recipe.id])
  assert.equal(indexed('text:pushing').includes(id), false)
})

test('finds read again are passages of the new rows, and leave no words behind', () => {
  const { id } = add({ title: 'Shanghai coffee' })
  replaceFound(u, id, [PLACE])
  writeWords(u, id)
  // replaceFound's delete cascades to the passages in SQL, past drop().
  dropFoundPassages(id)
  const [again] = replaceFound(u, id, [{ ...PLACE, name: 'Seesaw Coffee' }])
  writeWords(u, id)
  assert.deepEqual(foundPassages(id), [again.id])
  assert.equal(indexed('text:pushing').includes(id), false)
  const rows = Number(db().prepare('SELECT count(*) AS n FROM passage_words').get()?.n)
  const passages = Number(db().prepare('SELECT count(*) AS n FROM passages').get()?.n)
  assert.equal(rows, passages, 'every word-index row has its passage')
})

test('getItem lists the live finds, and a passage read back says which one it tells of', () => {
  const { id } = add({ title: 'Shanghai coffee' })
  const [place] = replaceFound(u, id, [PLACE])
  writeWords(u, id)
  assert.deepEqual(
    get(id).found.map(f => f.name),
    ['Pushing Coffee'],
  )
  const pid = Number(db().prepare("SELECT id FROM passages WHERE item_id = ? AND kind = 'found'").get(id)?.id)
  assert.equal(readPassages(u, [pid]).get(pid)?.foundId, place.id)
  assert.equal(passagesOf(u, id).find(p => p.id === pid)?.foundId, place.id, 'what a citation opens')
})

test('two finds that read the same are still a passage each', () => {
  const { id } = add({ title: 'Two branches' })
  const twins = replaceFound(u, id, [
    { ...PLACE, name: 'Al Baik', city: null, details: {} },
    { ...PLACE, name: 'Al Baik', city: null, details: {} },
  ])
  writeWords(u, id)
  assert.deepEqual(
    foundPassages(id),
    twins.map(f => f.id),
  )
})

test('every piece of a transcript knows its time', () => {
  const { id } = add()
  const text = transcriptOf(
    Array.from({ length: 200 }, (_, i) => ({ at: i * 20, text: `Sentence ${i} is about topic ${i * 7}, [aside].` })),
  )
  setContent(u, id, 'transcript', text)
  const body = passagesFor(get(id)).filter(p => p.kind === 'body')
  assert.ok(body.length > 5)
  for (const p of body) {
    assert.ok(p.at !== undefined && timeAt(text, p.at) !== null)
    assert.match(p.text, /^\[\d/, 'a piece opens with the time it starts at')
    assert.ok(!p.text.includes('\\'), 'the words, not their Markdown')
  }
})

test('captions kept before times were are cut as they always were', () => {
  const { id } = add()
  const text = 'what was said [12:34] and *more* '.repeat(100).trim()
  setContent(u, id, 'captions', text)
  const captions = passagesFor(get(id)).filter(p => p.kind === 'body')
  setContent(u, id, 'page', text)
  assert.deepEqual(
    captions,
    passagesFor(get(id)).filter(p => p.kind === 'body'),
  )
  assert.ok(captions[0].text.includes('[12:34] and *more*'))
  assert.equal(timeAt(text, captions[1].at ?? 0), null)
})
