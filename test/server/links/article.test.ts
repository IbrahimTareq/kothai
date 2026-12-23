// Unit tests for toArticle and plainText — the page-to-Markdown converter.
// Pure (html string in, Markdown out), so no network or fetch mocking.
import test from 'node:test'
import assert from 'node:assert/strict'
import { plainText } from '@kothai/api/markdown'
import { toArticle } from '../../../apps/server/links/article.ts'

const PAGE_URL = 'https://bake.example/posts/1'

// Readability needs a real-ish document: a <title>, and enough prose in a
// single container to beat the nav/footer noise around it.
function articlePage(body: string) {
  return `<!DOCTYPE html><html><head><title>Test Article</title></head><body>
    <nav><a href="/">Home</a><a href="/about">About</a></nav>
    <article><h1>Test Article</h1>${body}</article>
    <footer>Copyright 2026</footer>
  </body></html>`
}

const PROSE = 'Sourdough fermentation depends on wild yeast and lactic acid bacteria working together. '.repeat(6)
const PARA = `<p>${PROSE}</p>`

function convert(body: string) {
  const article = toArticle(articlePage(body), PAGE_URL)
  assert.ok(article, 'expected an article, got null')
  return article
}

test('headings, lists, quotes, links, emphasis and code survive as Markdown', () => {
  const { markdown } = convert(
    `${PARA}<h2>Rising</h2>
    <p>Use <strong>warm</strong> water and <em>patience</em>, then run <code>proof()</code>.
    See <a href="https://example.com/guide">the guide</a>.<br>Next line.</p>
    <ul><li>flour</li><li>water<ul><li>filtered</li></ul></li></ul>
    <ol><li>mix</li><li>wait</li></ol>
    <blockquote><p>Bread is life.</p></blockquote>
    <pre><code>let x = 1\nlet y = [2]</code></pre>`,
  )
  assert.match(markdown, /^## Rising$/m)
  assert.match(markdown, /Use \*\*warm\*\* water and \*patience\*, then run `proof\(\)`\./)
  assert.match(markdown, /See \[the guide\]\(https:\/\/example\.com\/guide\)\.\nNext line\./)
  assert.match(markdown, /^- flour\n- water\n {2}- filtered$/m)
  assert.match(markdown, /^1\. mix\n2\. wait$/m)
  assert.match(markdown, /^> Bread is life\.$/m)
  assert.match(markdown, /^```\nlet x = 1\nlet y = \[2\]\n```$/m)
  assert.doesNotMatch(markdown, /Copyright 2026/)
})

test('scripts, styles, forms, iframes and inline HTML leave only their text', () => {
  const { markdown } = convert(
    `${PARA}<p>Before <script>alert("x")</script><style>p { color: red }</style><span class="x">spanned</span>
    <iframe src="https://evil.example/frame"></iframe> after &lt;b&gt;bold&lt;/b&gt;.</p>
    <form><label>Your email</label><input name="email"></form>`,
  )
  assert.match(markdown, /Before spanned after \\<b>bold\\<\/b>\./)
  assert.doesNotMatch(markdown, /alert|color: red|evil\.example|<span|<iframe|<input|<form/)
})

test('a relative link and picture are made absolute; javascript: and data: are dropped', () => {
  const { markdown, pictures } = convert(
    `${PARA}<p>Read <a href="/more">more here</a> or <a href="javascript:alert(1)">click me</a>.</p>
    <figure><img src="/img/a.jpg" alt="A loaf"><figcaption>The crumb</figcaption></figure>
    <p><img src="data:image/png;base64,AAAA" alt="dot"> trailing words.</p>`,
  )
  assert.match(markdown, /Read \[more here\]\(https:\/\/bake\.example\/more\) or click me\./)
  assert.doesNotMatch(markdown, /javascript|data:/)
  assert.deepEqual(pictures, [{ src: 'https://bake.example/img/a.jpg', alt: 'A loaf' }])
  assert.match(markdown, /^!\[A loaf\]\(kothai-picture:0\)$/m)
  assert.match(markdown, /^\*The crumb\*$/m)
})

test('a lazy picture is found through data-src, srcset and noscript', () => {
  const { pictures } = convert(
    `${PARA}<p><img src="/placeholder.gif" data-src="/lazy/one.jpg" alt="one"></p>
    <p><img srcset="/s/small.jpg 400w, /s/big.jpg 1200w, /s/mid.jpg 800w" alt="two"></p>
    <p><img data-srcset="/x/1.jpg 1x, /x/2.jpg 2x" alt="three"></p>
    <p><img src="/blank.gif" alt=""><noscript><img src="/real/four.jpg" alt="four"></noscript></p>
    <p><img src="/lazy/one.jpg" alt="one again"></p>
    <p><img src="data:image/gif;base64,R0lGOD" srcset="data:image/gif;base64,R0lGOD 1w" data-srcset="/lz/five.jpg 800w" alt="five"></p>`,
  )
  assert.deepEqual(
    pictures.map(p => p.src),
    [
      'https://bake.example/lazy/one.jpg',
      'https://bake.example/s/big.jpg',
      'https://bake.example/x/2.jpg',
      'https://bake.example/real/four.jpg',
      'https://bake.example/lz/five.jpg',
    ],
  )
})

test('text that looks like Markdown stays text', () => {
  const { markdown, pictures } = convert(
    `${PARA}<p>[x](javascript:alert(1)) and ![y](https://e.example/z.png) and *not em* and _nor this_ and \`tick\` and &lt;i&gt;.</p>
    <p># Not a heading</p><p>> Not a quote</p><p>- Not a bullet</p><p>12. Not a list</p>
    <p>~~~ A scene break ~~~</p><p>3) Not a list either</p>`,
  )
  assert.equal(pictures.length, 0)
  const line = markdown.split('\n').find(l => l.includes('javascript')) || ''
  assert.doesNotMatch(line, /(?<!\\)[[\]()*_`<]/, 'every Markdown-special character is escaped')
  // ~~~ opens a code fence in the web app, and "3)" a numbered list.
  assert.doesNotMatch(markdown, /^(#|>|-|~|\d+[.)])/m)
  const text = plainText(markdown)
  assert.match(text, /\[x\]\(javascript:alert\(1\)\) and !\[y\]\(https:\/\/e\.example\/z\.png\) and \*not em\*/)
  assert.match(text, /_nor this_ and `tick` and <i>\./)
  for (const line of [
    '# Not a heading',
    '> Not a quote',
    '- Not a bullet',
    '12. Not a list',
    '~~~ A scene break ~~~',
    '3) Not a list either',
  ])
    assert.ok(text.split('\n').includes(line), `plainText lost "${line}"`)
})

test('a page with under 200 characters of text is not an article', () => {
  assert.equal(toArticle(articlePage('<p>Subscribe to continue reading this article.</p>'), PAGE_URL), null)
  assert.equal(toArticle('<!DOCTYPE html><html><body><div id="root"></div></body></html>', PAGE_URL), null)
})

test('an article stops at 30 pictures', () => {
  const figures = Array.from({ length: 40 }, (_, i) => `<p>Step ${i} of the bake.</p><p><img src="/p/${i}.jpg"></p>`)
  const { markdown, pictures } = convert(PARA + figures.join(''))
  assert.equal(pictures.length, 30)
  assert.equal(pictures[29].src, 'https://bake.example/p/29.jpg')
  assert.match(markdown, /kothai-picture:29\)/)
  assert.doesNotMatch(markdown, /kothai-picture:30\)/)
  // A dropped picture's words stay: only the picture goes.
  assert.match(markdown, /Step 39 of the bake\./)
})

test('an article stops at 500,000 characters, never inside a picture reference', () => {
  const page = (filler: string) => `${PARA}<p>${filler}</p><p><img src="/p/last.jpg" alt="last"></p>`
  // Where the picture reference starts depends on the prose before it; measure
  // that once, then size the filler so the cut lands mid-reference.
  const small = convert(page('w'.repeat(10)))
  const offset = small.markdown.indexOf('![last]') - 10
  const big = convert(page('w'.repeat(500_000 - offset - 5)))
  assert.ok(big.markdown.length <= 500_000, `markdown is ${big.markdown.length} characters`)
  assert.doesNotMatch(big.markdown, /!\[/)
  assert.deepEqual(big.pictures, [])
})

test('plainText drops picture references and link targets but keeps their words', () => {
  const text = plainText(
    '## Title\n\n![A loaf](kothai-picture:0)\n\nSee [the guide](https://example.com/x) **now**, *gently*, `run()`.\n\n- one\n  - two\n\n> quoted',
  )
  assert.equal(text, 'Title\n\nA loaf\n\nSee the guide now, gently, run().\n\none\ntwo\n\nquoted')
})

test('adjacent marks of one kind are written as one', () => {
  const { markdown } = convert(`${PARA}<p>Say <em>a</em><i>b</i> and <strong>c</strong><b>d</b>.</p>`)
  assert.match(markdown, /Say \*ab\* and \*\*cd\*\*\./)
})

// A hostile page must cost the save its article at most, never the save:
// meta.ts rethrows when a page gave nothing else. Nesting past 100 levels
// gives only its text; past 200 the page is no article (see the tests below).
test('a deeply nested page keeps its words and never throws', () => {
  const deep = (open: string, close: string) => `${open.repeat(190)}deep text${close.repeat(190)}`
  assert.match(convert(`${PARA}<p>${deep('<span>', '</span>')}</p>`).markdown, /deep text/)
  const quoted = convert(`${PARA}${deep('<blockquote>', '</blockquote>')}`).markdown
  const line = quoted.split('\n').find(l => l.includes('deep text')) || ''
  assert.ok(line.split('>').length - 1 <= 100, "quotes past the walk's depth give only their text")
})

// push(...items) overflowed the stack at about 130,000 items. An empty <span>
// gives the walk two segs and a <span>w</span> three, so this page, under every
// limit in readable.ts, still gives one span about 158,000.
test('a wide inline element never throws', () => {
  const { markdown } = convert(
    `${PARA}<p><span>${'<span>w</span>'.repeat(40_000)}${'<span></span>'.repeat(19_000)}</span></p>`,
  )
  assert.match(markdown, /w{1000}/)
})

// Timed against a page carrying the same load that never reaches the code
// under test, so a busy machine slows both alike. Even so, 2x + 100 ms failed
// once on a busy run; every slowdown these catch cost seconds, so each allows
// 5x + 500 ms.
function timed(body: string) {
  const started = performance.now()
  const article = toArticle(articlePage(PARA + body), PAGE_URL)
  return { article, ms: performance.now() - started }
}

// Each <i></i> keeps its space a separate text node, so the spaces reach wrap
// as one run. Both pages stay under readable.ts's limits, and both convert.
test('a long run of spaces inside a mark is cut in linear time', () => {
  const plain = timed(`<p>a<span>x${'<i></i> '.repeat(40_000)}y</span></p>`)
  const marked = timed(`<p>a<strong>x${'<i></i> '.repeat(40_000)}y</strong></p>`)
  assert.ok(plain.article && marked.article, 'both pages convert')
  assert.ok(marked.ms < 5 * plain.ms + 500, `marked ${Math.round(marked.ms)}ms, plain ${Math.round(plain.ms)}ms`)
})

// Readability is super-linear on nesting: a 3,000-level list (30 KB) ran for
// over 150 s, synchronously, freezing the server for one saved link.
test('a page nested too deep for Readability is not an article, and says so quickly', () => {
  const flat = timed(`<ul>${'<li>a</li>'.repeat(3000)}</ul>`)
  assert.ok(flat.article, 'an ordinary long list still converts')
  const deep = timed(`${'<ul><li>a'.repeat(3000)}${'</li></ul>'.repeat(3000)}`)
  assert.equal(deep.article, null)
  assert.ok(deep.ms < 5 * flat.ms + 500, `deep ${Math.round(deep.ms)}ms, flat ${Math.round(flat.ms)}ms`)
})

// The measure once began at documentElement, which linkedom makes the first
// element: a <meta> or any element before <html> left it counting one.
test('an element before <html> does not hide a deep page', () => {
  const list = `<ul><li>a${'<ul><li>a'.repeat(600)}${'</li></ul>'.repeat(600)}</li></ul>`
  const flat = timed(`<ul>${'<li>a</li>'.repeat(600)}</ul>`)
  for (const lead of ['<!DOCTYPE html><meta charset=utf-8>', '<x></x>']) {
    const started = performance.now()
    assert.equal(toArticle(`${lead}<html><body><article>${PARA}${list}</article></body></html>`, PAGE_URL), null)
    const ms = performance.now() - started
    assert.ok(ms < 5 * flat.ms + 500, `${lead}: ${Math.round(ms)}ms, flat ${Math.round(flat.ms)}ms`)
  }
})

test('a page of more than 60,000 elements or 100,000 nodes is not an article', () => {
  assert.equal(timed('<span></span>'.repeat(60_001)).article, null)
  // Comments split the text into separate nodes without adding elements.
  assert.equal(timed(`<p>${'a<!---->'.repeat(50_001)}</p>`).article, null)
})

test('plainText reads a fence inside a quote, and a long run of brackets in linear time', () => {
  assert.equal(plainText('> ```\n> a*b [x](y)\n> ```\n\n> after'), 'a*b [x](y)\n\nafter')
  const started = performance.now()
  assert.equal(plainText('['.repeat(100_000)), '['.repeat(100_000))
  assert.ok(performance.now() - started < 500, `took ${Math.round(performance.now() - started)}ms`)
})

// Inline code is not escaped, and cut() can drop its closing backtick, leaving
// its text bare: a 509 KB page left a run of `[a](` that plainText, rereading
// the rest of the line for each, took 13 s over — in the server, on every index.
test('plainText reads a run of links that never close in linear time', () => {
  const read = (s: string) => {
    const started = performance.now()
    plainText(s)
    return performance.now() - started
  }
  const hostile = `\`${'[a]('.repeat(100_000)}`
  const plain = read('a'.repeat(hostile.length))
  const ms = read(hostile)
  assert.ok(ms < 5 * plain + 500, `hostile ${Math.round(ms)}ms, plain ${Math.round(plain)}ms`)
})

test('plainText keeps a code block whole, even lines that look like a quote or a fence', () => {
  assert.equal(plainText('```\n> quoted\n> ```\na * b * c\n```\n\nafter'), '> quoted\n> ```\na * b * c\n\nafter')
})
