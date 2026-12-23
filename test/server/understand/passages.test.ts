// What of an item is searchable: one function decides, for words and meaning.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { passagesFor } from '../../../apps/server/understand/passages.ts'
import { db } from '../../../apps/server/core/db/open.ts'
import { replacePassages } from '../../../apps/server/core/db/passages.ts'
import { readPassages } from '../../../apps/server/core/db/search.ts'
import { plainText } from '../../../apps/server/links/article.ts'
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
