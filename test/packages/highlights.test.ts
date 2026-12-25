// The reader draws a highlight by cutting each rendered span where a stored
// highlight starts and ends; both are offsets into the stored text.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { citedPassage, cut, highlightWords, pdfParagraphs } from '@kothai/api/highlights'

test('cut splits a span at a mark’s start and end', () => {
  // "hello world" stored at 100; the mark covers "lo wo".
  assert.deepEqual(cut('hello world', 100, [{ id: 'h1', start: 103, end: 108 }]), [
    { text: 'hel', at: 100, mark: null },
    { text: 'lo wo', at: 103, mark: 'h1' },
    { text: 'rld', at: 108, mark: null },
  ])
  // A mark that only starts inside, and one that only ends inside.
  assert.deepEqual(
    cut('abcdef', 10, [
      { id: 'a', start: 5, end: 12 },
      { id: 'b', start: 14, end: 30 },
    ]),
    [
      { text: 'ab', at: 10, mark: 'a' },
      { text: 'cd', at: 12, mark: null },
      { text: 'ef', at: 14, mark: 'b' },
    ],
  )
})

test('a mark covering a whole span leaves it whole and marked', () => {
  assert.deepEqual(cut('word', 4, [{ id: 'h', start: 0, end: 50 }]), [{ text: 'word', at: 4, mark: 'h' }])
  assert.deepEqual(cut('word', 4, [{ id: 'h', start: 4, end: 8 }]), [{ text: 'word', at: 4, mark: 'h' }])
  // One that ends where the span starts, or starts where it ends, is not in it.
  assert.deepEqual(
    cut('word', 4, [
      { id: 'x', start: 0, end: 4 },
      { id: 'y', start: 8, end: 9 },
    ]),
    [{ text: 'word', at: 4, mark: null }],
  )
})

test('pdfParagraphs numbers pages from 1 and keeps offsets into the stored text', () => {
  const text = 'First para\nstill first.\n\nSecond.\n \n\fPage two.\f\fFour  \n\n\n  last. '
  const got = pdfParagraphs(text)
  assert.deepEqual(got, [
    { page: 1, at: 0, text: 'First para\nstill first.' },
    { page: 1, at: 25, text: 'Second.' },
    { page: 2, at: 36, text: 'Page two.' },
    { page: 4, at: 47, text: 'Four' },
    { page: 4, at: 58, text: 'last.' },
  ])
  for (const p of got) assert.equal(text.slice(p.at, p.at + p.text.length), p.text)
})

// A PDF read before pages were kept has its pages joined by line breaks, as
// passages.ts says: calling it all page 1 would send every citation to the
// wrong page until it is read again.
test('pdfParagraphs gives no page to text that has no page breaks', () => {
  assert.deepEqual(pdfParagraphs('One.\n\nTwo.'), [
    { page: null, at: 0, text: 'One.' },
    { page: null, at: 6, text: 'Two.' },
  ])
})

// What the list shows is read from the parsed article, not from the raw slice:
// half a link listed its address and half a bold its asterisks.
const words = (md: string, start: number, end: number) =>
  highlightWords(md)({ quote: md.slice(start, end), start, end })

test('a highlight running off a link lists its words, not its address', () => {
  const md = 'See [the words](https://b.example/x) and more'
  assert.equal(words(md, md.indexOf('the'), md.length), 'the words and more')
  assert.equal(words(md, 0, md.indexOf('](')), 'See the words')
})

test('a highlight starting inside bold words lists them without the marks', () => {
  const md = 'Some **bold** then more'
  assert.equal(words(md, md.indexOf('bold'), md.indexOf(' more')), 'bold then')
})

test('a highlight inside fenced code keeps what the code says', () => {
  const md = 'Call it.\n\n```\nf(**kwargs**)\n```\n'
  assert.equal(words(md, md.indexOf('**'), md.indexOf(')')), '**kwargs**')
})

test('a highlight across two paragraphs lists both, apart', () => {
  const md = 'First ends here.\n\nSecond starts here.'
  assert.equal(words(md, md.indexOf('ends'), md.indexOf(' here.', 20)), 'ends here. Second starts')
})

// Its offsets point into a copy that is gone; the quote is all there is.
test('a highlight whose words are gone lists its quote as words', () => {
  assert.equal(
    highlightWords('Other text now.')({ quote: '[a](https://x.example) \\(b\\)', start: null, end: null }),
    'a (b)',
  )
})

// Words with no one offset (an escaped link's, code in a quote) have no edge to
// cut, but a highlight running across them covers them whole. Dropped, the
// common Turndown link "[my\_project](…)" left "See  and more".
test('a highlight across a link with escaped words keeps them', () => {
  const md = 'See [a \\[1\\]](https://x.example) and more'
  assert.equal(words(md, 0, md.length), 'See a [1] and more')
  const quoted = 'Top.\n\n> ```\n> code here\n> ```\n\nAfter.'
  assert.equal(words(quoted, 0, quoted.length), 'Top. code here After.')
  // A highlight ending before such a link does not take it.
  assert.equal(words(md, 0, 3), 'See')
})

// Re-anchoring matches the raw quote anywhere, so offsets can fall wholly
// inside words with no place: listed as "", the row was blank and search
// dropped the passage.
test('a highlight with no placed words in it lists its quote as words', () => {
  const md = 'See [a \\[1\\]](https://x.example) and more'
  assert.equal(words(md, md.indexOf('a \\['), md.indexOf('](')), 'a [1]')
})

// A paragraph's time is drawn as a button, and is no part of the words: marked
// from the time, a citation scrolled to the end of the paragraph before, and one
// to the first paragraph went nowhere.
test('a passage of a transcript is marked from its words, not from its time', () => {
  const text = '[0:00] One thing.\n\n[12:34] Another \\[thing\\].'
  const mark = (at: number, words: string) => {
    const passage = { id: 1, kind: 'body', text: words, at, page: null, foundId: null }
    const found = citedPassage([passage], { id: 1, text: null }, { text, textSource: 'transcript' })?.mark
    return found && text.slice(found.start, found.end)
  }
  assert.equal(mark(0, '[0:00] One thing.'), 'One thing.')
  assert.equal(mark(text.indexOf('[12:34]'), '[12:34] Another [thing].'), 'Another \\[thing\\].')
})
