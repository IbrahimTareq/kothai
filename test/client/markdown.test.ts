import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseMarkdown as parseMarkdownAt, parseInline as parseInlineAt } from '../../packages/api/src/markdown.ts'
import type { Block, Inline } from '../../packages/api/src/markdown.ts'

// Most of these are about shape, not place: the offsets every span carries are
// dropped, and tested on their own below.
const bare = <T>(x: T): T => JSON.parse(JSON.stringify(x, (k, v) => (k === 'at' ? undefined : v)))
const parseMarkdown = (src: string): Block[] => bare(parseMarkdownAt(src))
const parseInline = (src: string): Inline[] => bare(parseInlineAt(src))

// The Ask view renders answers through this parser. Its job is narrow: catch
// the handful of marks a local answer model emits, and leave everything else
// alone rather than guess.

const text = (spans: Inline[]): string =>
  spans.map(s => (s.kind === 'br' ? '\n' : 'spans' in s ? text(s.spans) : s.text)).join('')

test('plain prose is one paragraph', () => {
  const b = parseMarkdown('The notes do not mention Kubernetes.')
  assert.equal(b.length, 1)
  assert.equal(b[0].kind, 'p')
  assert.equal(text((b[0] as Extract<Block, { kind: 'p' }>).spans), 'The notes do not mention Kubernetes.')
})

test('a blank line starts a new paragraph', () => {
  const b = parseMarkdown('First point.\n\nSecond point.')
  assert.deepEqual(
    b.map(x => x.kind),
    ['p', 'p'],
  )
})

test('a single newline inside a paragraph is a hard break, not a lost line', () => {
  const b = parseMarkdown('Line one\nLine two')
  assert.equal(b.length, 1)
  const spans = (b[0] as Extract<Block, { kind: 'p' }>).spans
  assert.ok(spans.some(s => s.kind === 'br'))
  assert.equal(text(spans), 'Line one\nLine two')
})

test('empty input produces no blocks', () => {
  assert.deepEqual(parseMarkdown(''), [])
  assert.deepEqual(parseMarkdown('   \n\n  '), [])
})

test('consecutive bullets collapse into one list', () => {
  const b = parseMarkdown('- alpha\n- beta\n- gamma')
  assert.equal(b.length, 1)
  const list = b[0] as Extract<Block, { kind: 'ul' }>
  assert.equal(list.kind, 'ul')
  assert.deepEqual(
    list.items.map(it => text(it.spans)),
    ['alpha', 'beta', 'gamma'],
  )
})

test('numbered lists keep the number they started at', () => {
  const list = parseMarkdown('3. third\n4. fourth')[0] as Extract<Block, { kind: 'ol' }>
  assert.equal(list.kind, 'ol')
  assert.equal(list.start, 3)
  assert.deepEqual(
    list.items.map(it => text(it.spans)),
    ['third', 'fourth'],
  )
})

test('a paragraph before a list is not absorbed into it', () => {
  const b = parseMarkdown('Here is what I found:\n- alpha\n- beta')
  assert.deepEqual(
    b.map(x => x.kind),
    ['p', 'ul'],
  )
})

test('headings become headings instead of literal hashes', () => {
  const h = parseMarkdown('## Saved notes')[0] as Extract<Block, { kind: 'h' }>
  assert.equal(h.kind, 'h')
  assert.equal(h.level, 2)
  assert.equal(text(h.spans), 'Saved notes')
})

test('a fenced block keeps its body verbatim and records the language', () => {
  const pre = parseMarkdown('```js\nconst a = 1\n\nconst b = 2\n```')[0] as Extract<Block, { kind: 'pre' }>
  assert.equal(pre.kind, 'pre')
  assert.equal(pre.lang, 'js')
  assert.equal(pre.text, 'const a = 1\n\nconst b = 2')
})

test('an unclosed fence still yields a code block rather than eating the answer', () => {
  const pre = parseMarkdown('```\nconst a = 1')[0] as Extract<Block, { kind: 'pre' }>
  assert.equal(pre.kind, 'pre')
  assert.equal(pre.text, 'const a = 1')
})

test('markdown inside a fence is left alone', () => {
  const pre = parseMarkdown('```\n- not a list\n**not bold**\n```')[0] as Extract<Block, { kind: 'pre' }>
  assert.equal(pre.text, '- not a list\n**not bold**')
})

test('a horizontal rule is dropped rather than shown as dashes', () => {
  const b = parseMarkdown('before\n\n---\n\nafter')
  assert.deepEqual(
    b.map(x => x.kind),
    ['p', 'p'],
  )
})

test('bold, italic and code spans are recognised', () => {
  assert.deepEqual(parseInline('a **b** c *d* e `f` g'), [
    { kind: 'text', text: 'a ' },
    { kind: 'strong', spans: [{ kind: 'text', text: 'b' }] },
    { kind: 'text', text: ' c ' },
    { kind: 'em', spans: [{ kind: 'text', text: 'd' }] },
    { kind: 'text', text: ' e ' },
    { kind: 'code', text: 'f' },
    { kind: 'text', text: ' g' },
  ])
})

test('bold is not read as two italics', () => {
  assert.deepEqual(parseInline('**loud**'), [{ kind: 'strong', spans: [{ kind: 'text', text: 'loud' }] }])
})

test('a code span wins over emphasis inside it', () => {
  assert.deepEqual(parseInline('`a * b * c`'), [{ kind: 'code', text: 'a * b * c' }])
})

test('stray asterisks stay literal', () => {
  assert.deepEqual(parseInline('2 * 3 * 4'), [{ kind: 'text', text: '2 * 3 * 4' }])
  assert.deepEqual(parseInline('a * b'), [{ kind: 'text', text: 'a * b' }])
})

test('underscores are never emphasis — snake_case survives', () => {
  assert.deepEqual(parseInline('call site_name_here now'), [{ kind: 'text', text: 'call site_name_here now' }])
})

test('a bold run at the start of a line is not mistaken for a bullet', () => {
  const b = parseMarkdown('**Summary:** two notes matched.')
  assert.equal(b[0].kind, 'p')
  assert.equal((b[0] as Extract<Block, { kind: 'p' }>).spans[0].kind, 'strong')
})

test('citation markers pass through untouched for the linkifier', () => {
  const spans = parseInline('The note [1] and the other [2].')
  assert.equal(text(spans), 'The note [1] and the other [2].')
})

// A saved article is stored as Markdown (apps/server/links/article.ts) and read
// through this same parser, so it also reads what that converter writes: links,
// pictures on their own line, quotes, one nested list level and its escapes.

test('links, pictures, quotes and nested lists parse', () => {
  const b = parseMarkdown(
    [
      'See [the report](https://example.com/a%28b%29) now.',
      '',
      '![A heron](/api/v1/files/3f2a-9c_1)',
      '*The heron at dawn.*',
      '',
      '> Said once.',
      '>',
      '> > Said twice.',
      '',
      '- one',
      '  - one a',
      '  1. one b',
      '- two',
      '',
      '~~~',
      '```not closed by this',
      '~~~',
    ].join('\n'),
  )
  assert.deepEqual(
    b.map(x => x.kind),
    ['p', 'img', 'p', 'quote', 'ul', 'pre'],
  )
  assert.deepEqual((b[0] as Extract<Block, { kind: 'p' }>).spans, [
    { kind: 'text', text: 'See ' },
    { kind: 'link', text: 'the report', href: 'https://example.com/a%28b%29' },
    { kind: 'text', text: ' now.' },
  ])
  assert.deepEqual(b[1], { kind: 'img', alt: 'A heron', src: '/api/v1/files/3f2a-9c_1' })
  assert.deepEqual((b[2] as Extract<Block, { kind: 'p' }>).spans, [
    { kind: 'em', spans: [{ kind: 'text', text: 'The heron at dawn.' }] },
  ])
  const quote = b[3] as Extract<Block, { kind: 'quote' }>
  assert.deepEqual(
    quote.blocks.map(x => x.kind),
    ['p', 'quote'],
  )
  assert.deepEqual((quote.blocks[1] as Extract<Block, { kind: 'quote' }>).blocks, [
    { kind: 'p', spans: [{ kind: 'text', text: 'Said twice.' }] },
  ])
  const list = b[4] as Extract<Block, { kind: 'ul' }>
  assert.deepEqual(
    list.items.map(it => text(it.spans)),
    ['one', 'two'],
  )
  assert.deepEqual(
    list.items[0].sub?.items.map(it => text(it.spans)),
    ['one a', 'one b'],
  )
  assert.equal((b[5] as Extract<Block, { kind: 'pre' }>).text, '```not closed by this')
})

test('only safe links and stored pictures render', () => {
  for (const href of ['javascript:alert%281%29', 'JaVaScRiPt:x', 'data:text/html,x', '/relative', 'mailto:a@b.c'])
    assert.deepEqual(parseInline(`[click](${href})`), [{ kind: 'text', text: 'click' }], href)
  // Parentheses in a url are written %28 and %29, so this is not a link at all.
  assert.deepEqual(parseInline('[click](javascript:alert(1))'), [
    { kind: 'text', text: '[click](javascript:alert(1))' },
  ])
  for (const src of ['https://evil.example/p.png', 'data:image/png;base64,AAAA', '/api/v1/files/../x', '/elsewhere'])
    assert.deepEqual(parseMarkdown(`![pic](${src})`), [], src)
  assert.deepEqual(parseInline('<script>alert(1)</script>'), [{ kind: 'text', text: '<script>alert(1)</script>' }])
  // A picture is a whole line; one inside a sentence is not drawn.
  assert.ok(parseMarkdown('see ![pic](/api/v1/files/a) here').every(x => x.kind === 'p'))
})

test('escaped characters are shown, never read as syntax', () => {
  // Words only, each escaped character opening a span of its own (so its offset
  // skips the backslash).
  const escaped = parseInline('\\[x\\](javascript:alert\\(1\\)) \\*no\\* \\_ \\` \\< \\\\')
  assert.ok(escaped.every(s => s.kind === 'text'))
  assert.equal(text(escaped), '[x](javascript:alert(1)) *no* _ ` < \\')
  assert.deepEqual(
    parseMarkdown('\\# not a heading\n\n\\> not a quote\n\n\\- not a bullet\n\n1\\. not a number').map(x =>
      x.kind === 'p' ? text(x.spans) : x.kind,
    ),
    ['# not a heading', '> not a quote', '- not a bullet', '1. not a number'],
  )
  // Escapes inside a mark or a link's words are undone too; code is verbatim.
  assert.deepEqual(parseInline('**a\\*b** [c\\]d](https://e.f) `g\\*h`'), [
    {
      kind: 'strong',
      spans: [
        { kind: 'text', text: 'a' },
        { kind: 'text', text: '*b' },
      ],
    },
    { kind: 'text', text: ' ' },
    { kind: 'link', text: 'c]d', href: 'https://e.f' },
    { kind: 'text', text: ' ' },
    { kind: 'code', text: 'g\\*h' },
  ])
  assert.deepEqual(parseMarkdown('![a \\[1\\]](/api/v1/files/x)'), [
    { kind: 'img', alt: 'a [1]', src: '/api/v1/files/x' },
  ])
})

test('a link inside a mark keeps its href, and a mark never cuts through a link', () => {
  assert.deepEqual(parseInline('**see [this](https://a.b)**'), [
    {
      kind: 'strong',
      spans: [
        { kind: 'text', text: 'see ' },
        { kind: 'link', text: 'this', href: 'https://a.b' },
      ],
    },
  ])
  assert.deepEqual(parseInline('*[a](https://x.y/*z)*'), [
    { kind: 'em', spans: [{ kind: 'link', text: 'a', href: 'https://x.y/*z' }] },
  ])
  // A link's own words keep only their text.
  assert.deepEqual(parseInline('[**bold** words](https://a.b)'), [
    { kind: 'link', text: 'bold words', href: 'https://a.b' },
  ])
  assert.deepEqual(parseInline('***both***'), [{ kind: 'strong', spans: [{ kind: 'text', text: 'both' }] }])
})

// A "~~~" scene break used to turn the rest of an article into one code block.
// The server escapes it now (and "1)"); an article saved before that still
// reads, because a fence's info string may not hold its own marker.
test('a scene break is not a fence, and a fence closes only on a bare line', () => {
  const kinds = (src: string) => parseMarkdown(src).map(x => (x.kind === 'p' ? text(x.spans) : x.kind))
  assert.deepEqual(kinds('Before.\n\n\\~~~ scene break ~~~\n\nAfter one.'), [
    'Before.',
    '~~~ scene break ~~~',
    'After one.',
  ])
  assert.deepEqual(kinds('Before.\n\n~~~ scene break ~~~\n\nAfter one.'), [
    'Before.',
    '~~~ scene break ~~~',
    'After one.',
  ])
  assert.deepEqual(kinds('1\\) not a list\n\n2) a list'), ['1) not a list', 'ol'])
  const pre = parseMarkdown('```\n```js\nstill code\n```\nafter')
  assert.deepEqual(pre[0], { kind: 'pre', text: '```js\nstill code', lang: '' })
  assert.equal(pre[1].kind, 'p')
})

// The parser runs in the browser on a saved page's text, which anyone could
// have written. The server's converter shipped three patterns this week that
// rescanned from every position (ed0f3c6 among them); a hostile article must
// cost what a plain one of the same length costs.
test('a hostile article parses in linear time', () => {
  // Each size in turn: a quadratic parse fails in a second at the small one
  // instead of hanging the suite for minutes at the large one.
  // The floor under the plain time is for busy machines: at 5ms, parallel test
  // runs failed this twice (140ms), and a quadratic parse at 20,000 characters
  // still takes seconds.
  for (const n of [20_000, 500_000]) {
    const fill = (unit: string) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n)
    const time = (src: string) => {
      const t = performance.now()
      parseMarkdownAt(src)
      return performance.now() - t
    }
    const plain = Math.max(time(fill('lorem ipsum dolor ')), 20)
    // Each in a paragraph ("x" first: a bare line of asterisks is a rule), then
    // as the line kinds that read their own prefix.
    const units = ['[a](', '![', '![a](', '\\', '*', '`', '**a ', '*a\\', '[a](b[', '[', '[a\\', '`a`', '*a*']
    units.push('*[a](b*', '**[a](https://x)', '*[a](')
    for (const src of [...units.map(u => `x${fill(u)}`), fill('> '), fill('- '), fill('a\n'), `- a\n${fill('  - ')}`]) {
      const took = time(src)
      assert.ok(
        took < plain * 25,
        `${n} of ${JSON.stringify(src.slice(0, 8))}: ${took.toFixed(0)}ms vs plain ${plain.toFixed(0)}ms`,
      )
    }
  }
})

// A highlight is stored as offsets into the stored Markdown, and the reader
// draws it over the spans this parse returns, so each span says where its first
// character came from.
test('every text span is the source slice it came from', () => {
  const source = [
    '# A *heading* here',
    '',
    'Some **bold** words, [a link](https://a.b/c) and `code`, then \\[x\\] escaped.',
    'A second line with a [bad](javascript:x) link.',
    '',
    '- one *item*',
    '  - a sub `item`',
    '3. numbered',
    '',
    '```js',
    'const a = 1',
    '```',
    '',
    '> quoted **words**',
    '> ```',
    '> quoted code',
    '> ```',
  ].join('\n')
  const seen: string[] = []
  const walk = (spans: Inline[]) => {
    for (const s of spans) {
      if (s.kind === 'br') continue
      if ('spans' in s) walk(s.spans)
      else {
        assert.ok(s.at !== undefined, JSON.stringify(s))
        assert.equal(source.slice(s.at, s.at + s.text.length), s.text, JSON.stringify(s))
        seen.push(s.text)
      }
    }
  }
  const visit = (blocks: Block[], quoted: boolean) => {
    for (const b of blocks) {
      if (b.kind === 'p' || b.kind === 'h') walk(b.spans)
      else if (b.kind === 'ul' || b.kind === 'ol')
        for (const item of b.items) {
          walk(item.spans)
          for (const sub of item.sub?.items ?? []) walk(sub.spans)
        }
      else if (b.kind === 'quote') visit(b.blocks, true)
      else if (b.kind === 'pre') {
        // Code in a quote has a ">" cut from each line: it is no one slice.
        if (quoted) assert.equal('at' in b, false)
        else assert.equal(source.slice(b.at, (b.at ?? 0) + b.text.length), b.text)
      }
    }
  }
  visit(parseMarkdownAt(source), false)
  // The escaped character opens a span of its own, so the backslash before it
  // is never inside one.
  assert.ok(seen.includes('[x'))
  assert.ok(seen.includes('] escaped.'))
  assert.ok(seen.includes('a link'))
  assert.ok(seen.includes('bad'))
})

test('a span keeps its place when the source breaks lines with \\r\\n', () => {
  const source = 'one\r\ntwo **three**'
  const p = parseMarkdownAt(source)[0] as Extract<Block, { kind: 'p' }>
  const strong = p.spans[3] as Extract<Inline, { kind: 'strong' }>
  const three = strong.spans[0] as Extract<Inline, { kind: 'text' }>
  assert.equal(source.slice(three.at, three.at + 5), 'three')
})

// A footnote is written "[\[1\]](…)" by the converter: its words are "[1]", which
// is not what the source holds there, so no offset would be true of them.
test('a link whose words are not the source as written has no place', () => {
  for (const src of ['[\\[1\\]](https://a.b)', '[**b** c](https://a.b)']) {
    const [link] = parseInlineAt(src)
    assert.equal(link.kind, 'link', src)
    assert.equal('at' in link, false, src)
  }
  assert.deepEqual(parseInlineAt('x [plain](https://a.b)')[1], {
    kind: 'link',
    text: 'plain',
    href: 'https://a.b',
    at: 3,
  })
})
