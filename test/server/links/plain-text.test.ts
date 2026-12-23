// Search reads an article through plainText and the reader through
// parseMarkdown (both in packages/api/src/markdown.ts). Where they
// disagree, a search finds words the reader never shows, or a highlight's quote
// is words search never had: "~~~" fences, stray asterisks, rules and inline
// pictures all read differently in each until this test held them together.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type Block, type Inline, parseMarkdown, plainText } from '@kothai/api/markdown'

const spans = (list: Inline[]): string =>
  list.map(s => (s.kind === 'br' ? ' ' : 'spans' in s ? spans(s.spans) : s.text)).join('')
const shown = (blocks: Block[]): string[] =>
  blocks.flatMap(b => {
    if (b.kind === 'p' || b.kind === 'h') return [spans(b.spans)]
    if (b.kind === 'pre') return [b.text]
    if (b.kind === 'img') return [b.alt]
    if (b.kind === 'quote') return shown(b.blocks)
    return b.items.flatMap(item => [spans(item.spans), ...(item.sub?.items.map(sub => spans(sub.spans)) ?? [])])
  })
const words = (s: string) => s.split(/\s+/).filter(Boolean).join(' ')

const ARTICLE = [
  '# A *heading* with `code`',
  '',
  'Prose with **bold**, *em*, ***both***, a [link](https://a.b/c) and a [bad one](javascript:x).',
  'Arithmetic stays: 2 * 3 * 4, and a * b.',
  'Escapes: \\[x\\](y) \\*not em\\* \\# \\\\ done.',
  'An inline picture ![in line](/api/v1/files/a) is words.',
  '',
  '***',
  '',
  '---',
  '',
  '![A stored picture](/api/v1/files/3f2a-9c_1)',
  '',
  '![A remote picture](https://evil.example/p.png)',
  '',
  '- one *item*',
  '  - a sub `item`',
  '3. numbered',
  '',
  '```js',
  '# not a heading',
  '2 * 3 [x](y)',
  '```',
  '',
  '~~~',
  '# still code',
  '```not closed by this',
  '~~~',
  '',
  '~~~ scene break ~~~',
  '',
  '````',
  '',
  '> quoted **words**',
  '>',
  '> > deeper',
  '> ```',
  '> quoted *code*',
  '> ```',
  '',
  'The end.',
].join('\n')

test('plainText gives the words parseMarkdown shows', () => {
  assert.equal(words(plainText(ARTICLE)), words(shown(parseMarkdown(ARTICLE)).join('\n')))
})

test('each reading the review found apart reads the same', () => {
  for (const src of ['~~~\n# x\n~~~', '2 * 3 * 4', '***\n\nok', 'x ![p](/api/v1/files/a) y', '````\nx\n````'])
    assert.equal(words(plainText(src)), words(shown(parseMarkdown(src)).join('\n')), JSON.stringify(src))
})
