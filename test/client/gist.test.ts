// The gist (item.summary, a sentence written for a person) sits wherever a
// person decides whether a save is the one: under their note in the expanded
// view, on an Ask source, and on the phone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

// Node strips types but not JSX and wants extensions, so the web app's modules
// are compiled and resolved here: what a view renders is checked, not how it is
// spelled. The dialog is a passthrough, since a portal renders nothing without a
// page to render into.
const DIALOG = 'data:text/javascript,export const Dialog = p => p.children'
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('/ui/Dialog')) return { url: DIALOG, shortCircuit: true }
    if (specifier.startsWith('.') && context.parentURL?.includes('/apps/web/'))
      for (const ext of ['.tsx', '.ts']) {
        const url = new URL(specifier + ext, context.parentURL)
        if (existsSync(url)) return next(url.href, context)
      }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX },
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

async function render(path: string, name: string, props: object): Promise<string> {
  const mod: Record<string, FunctionComponent<object>> = await import(
    new URL(`../../apps/web/${path}`, import.meta.url).href
  )
  return renderToStaticMarkup(createElement(mod[name], props))
}

const src = (path: string) => readFileSync(new URL(`../../apps/${path}`, import.meta.url), 'utf8')
const lede = (note: string, gist: string) => render('components/Lede.tsx', 'Lede', { note, gist })

const save = (more: object) => ({ id: 'a', ts: 0, type: 'link', tags: [], title: 'Ragu', ...more })
const expanded = (more: object) =>
  render('views/Expanded.tsx', 'ExpandedView', { item: save(more), spaces: [], onClose() {} })
const count = (html: string, text: string) => html.split(text).length - 1
const inSidebar = (html: string) => /<aside[\s\S]*<p class="exp-gist">A slow ragu\.<\/p>/.test(html)

test('the lede shows the note and the gist under it', async () => {
  assert.equal(
    await lede('Try on Sunday', 'A slow ragu.'),
    '<p class="exp-article-lede yours">Try on Sunday</p><p class="exp-gist">A slow ragu.</p>',
  )
  assert.match(src('web/styles/views/expanded.css'), /\.exp-gist\{[^}]*color:var\(--ink-dim\)/)
  assert.match(src('web/styles/views/expanded.css'), /\.exp-article-lede\.yours\{color:var\(--ink\)\}/)
})

test('with no note the gist is the lede', async () => {
  assert.equal(await lede('', 'A slow ragu.'), '<p class="exp-article-lede">A slow ragu.</p>')
  assert.equal(await lede('Try on Sunday', ''), '<p class="exp-article-lede yours">Try on Sunday</p>')
  assert.equal(await lede('', ''), '')
})

for (const [kind, more] of [
  ['image', { type: 'image' }],
  ['note', { type: 'note', note: 'Ragu\nslow' }],
  ['GitHub', { url: 'https://github.com/a/b' }],
  ['Reddit', { url: 'https://reddit.com/r/a/comments/b' }],
  ['media', { type: 'video' }],
] as const)
  test(`a saved ${kind} shows its gist once, in the sidebar`, async () => {
    const html = await expanded({ ...more, summary: 'A slow ragu.' })
    assert.ok(inSidebar(html), html)
    assert.equal(count(html, 'A slow ragu.'), 1)
  })

for (const [kind, more] of [
  ['article', { url: 'https://example.com/ragu' }],
  ['PDF', { type: 'pdf' }],
] as const)
  test(`a saved ${kind} shows its gist once, in the lede and not the sidebar`, async () => {
    const html = await expanded({ ...more, note: 'Try on Sunday', summary: 'A slow ragu.' })
    assert.ok(!inSidebar(html), html)
    assert.match(html, /exp-article-lede yours">Try on Sunday<\/p><p class="exp-gist">A slow ragu\./)
    assert.equal(count(html, 'A slow ragu.'), 1)
  })

// On a phone the two stacked, and the headline filled most of the screen twice.
test('an article and a PDF print their title once, and every other save in the sidebar', async () => {
  const side = async (more: object) => (await expanded(more)).split('<aside')[1].includes('Ragu')
  assert.equal(await side({ url: 'https://example.com/ragu' }), false)
  assert.equal(await side({ type: 'pdf' }), false)
  assert.equal(await side({ type: 'image' }), true)
  // Under the dialog's own h2, so an h1 here jumped back up a level.
  assert.match(await expanded({ type: 'pdf' }), /<h2 class="exp-article-title">/)
})

test('a GitHub save with a note keeps the note in its field and the gist in the sidebar', async () => {
  const html = await expanded({ url: 'https://github.com/a/b', note: 'Try on Sunday', summary: 'A slow ragu.' })
  assert.match(html, /exp-field-val">Try on Sunday<\/div>/)
  assert.ok(inSidebar(html), html)
})

// The excerpt was the note first, so a noted link's tile never said what it was.
test('an Ask source tile without a picture shows the gist rather than the note', async () => {
  const tile = (more: object) =>
    render('components/Answer.tsx', 'AiAnswer', {
      m: { lead: 'Yes [1].', cited: [save(more)] },
      jumpTo() {},
    })
  const both = await tile({ note: 'Try on Sunday', summary: 'A slow ragu.' })
  assert.match(both, /tile-excerpt">A slow ragu\.</)
  assert.equal(count(both, 'A slow ragu.'), 1)
  assert.match(await tile({ note: 'Try on Sunday' }), /tile-excerpt">Try on Sunday</)
})

test('an Ask source tile with a picture still shows the gist', () => {
  const cap = src('web/components/Answer.tsx').split('className="tile-cap"')[1].split('</article>')[0]
  assert.match(cap, /\{media && it\.summary && <span className="tile-gist">\{it\.summary\}<\/span>\}/)
  assert.match(src('web/styles/views/core.css'), /\.tile-gist\{[^}]*-webkit-line-clamp:1/)
})

// Drawn as they were cited, tiles pushed in under the sentence being read.
test("an answer's sources wait for its last word, and come in citation order", async () => {
  const cited = ['a', 'b', 'c'].map(id => save({ id, title: `Title ${id}` }))
  const answer = (streaming: boolean) =>
    render('components/Answer.tsx', 'AiAnswer', { m: { lead: 'Two [2]. One [1].', streaming, cited }, jumpTo() {} })
  assert.doesNotMatch(await answer(true), /preview-list|Also considered|msg-copy/)
  const done = await answer(false)
  assert.match(done, /tile-title">Title a<[\s\S]*tile-title">Title b</)
  assert.match(done, /class="msg-foot"[\s\S]*Also considered[\s\S]*msg-copy/)
  // Against the word it follows, with no space for a line to break at.
  assert.match(done, /Two<span class="cite">/)
})

// Words was skipped for a note, so a saved note had no gist on the phone.
test('the phone shows the gist for every type, under the note', () => {
  const screen = src('mobile/src/app/item/[id].tsx')
  assert.match(src('mobile/src/ui/Reading.tsx'), /const lede = item\.summary \|\| item\.siteText/)
  assert.match(screen, /\{item\.note \? yours : null\}\s*<Words\s[^>]*\/>\s*\{item\.note \? null : yours\}/)
})

// The sidebar was three titled boxes and four bare glyphs, one of them a second
// copy of the stage's own way out.
test('the sidebar has one way out, and only where the stage has none', async () => {
  const actions = async (more: object) => (await expanded(more)).split('class="exp-side-actions"')[1]
  const reel = { type: 'video', url: 'https://www.instagram.com/reel/x/', host: 'instagram.com' }
  assert.match(
    await actions(reel),
    /<a[^>]*href="https:\/\/www\.instagram\.com\/reel\/x\/"[^>]*><svg [^>]*aria-hidden="true".*?<\/svg>Open on Instagram<\/a>/,
  )
  assert.match(await actions({ type: 'image', file: '/files/a.png' }), /href="\/files\/a\.png"[^>]*>Open image<\/a>/)
  for (const more of [
    { url: 'https://github.com/a/b', host: 'github.com' },
    { url: 'https://example.com/a', host: 'example.com' },
    { type: 'pdf', file: '/files/a.pdf' },
    { type: 'note' },
  ])
    assert.doesNotMatch(await actions(more), /<a /, JSON.stringify(more))
})

test('a re-tag under way is said beside the tags', async () => {
  assert.match(await expanded({ pending: true }), />Tags<[\s\S]*Tagging…/)
  assert.doesNotMatch(await expanded({}), /Tagging…/)
})
