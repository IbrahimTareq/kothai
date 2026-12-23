// The gist (item.summary, a sentence written for a person) sits wherever a
// person decides whether a save is the one: under their note in the expanded
// view, on an Ask source, and on the phone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const src = (path: string) => readFileSync(new URL(`../../apps/${path}`, import.meta.url), 'utf8')

// Node strips types but not JSX, so the component is compiled here: what it
// renders is checked, not how it is spelled.
function lede(note: string, gist: string): string {
  const { outputText } = ts.transpileModule(src('web/components/Lede.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  })
  const exports: { Lede?: FunctionComponent<{ note: string; gist: string }> } = {}
  new Function('require', 'exports', outputText)(createRequire(import.meta.url), exports)
  return renderToStaticMarkup(createElement(exports.Lede!, { note, gist }))
}

test('the lede shows the note and the gist under it', () => {
  assert.equal(
    lede('Try on Sunday', 'A slow ragu.'),
    '<p class="exp-article-lede yours">Try on Sunday</p><p class="exp-gist">A slow ragu.</p>',
  )
  assert.match(src('web/styles/views/expanded.css'), /\.exp-gist\{[^}]*color:var\(--ink-dim\)/)
  assert.match(src('web/styles/views/expanded.css'), /\.exp-article-lede\.yours\{color:var\(--ink\)\}/)
})

test('with no note the gist is the lede', () => {
  assert.equal(lede('', 'A slow ragu.'), '<p class="exp-article-lede">A slow ragu.</p>')
  assert.equal(lede('Try on Sunday', ''), '<p class="exp-article-lede yours">Try on Sunday</p>')
  assert.equal(lede('', ''), '')
})

test('an article and a PDF open with the lede', () => {
  for (const file of ['web/views/ArticlePanel.tsx', 'web/views/OwnPanel.tsx'])
    assert.match(src(file), /<Lede note=\{item\.note \|\| ''\} gist=\{item\.summary \|\| ''\} \/>/, file)
})

test('a media save shows its gist in the sidebar under the meta line', () => {
  const side = src('web/views/Expanded.tsx').split('className="exp-meta"')[1].split('className="exp-sec"')[0]
  assert.match(
    side,
    /<\/div>\s*\{isMediaFirst\(item\) && item\.summary && <p className="exp-gist">\{item\.summary\}<\/p>\}/,
  )
})

test('an Ask source tile with a picture still shows the gist', () => {
  const cap = src('web/components/Answer.tsx').split('className="tile-cap"')[1].split('</article>')[0]
  assert.match(cap, /\{media && it\.summary && <span className="tile-gist">\{it\.summary\}<\/span>\}/)
  assert.match(src('web/styles/views/core.css'), /\.tile-gist\{[^}]*-webkit-line-clamp:1/)
})

// Words was skipped for a note, so a saved note had no gist on the phone.
test('the phone shows the gist for every type, under the note', () => {
  const screen = src('mobile/src/app/item/[id].tsx')
  assert.match(screen, /const lede = item\.summary \|\| item\.siteText/)
  assert.match(screen, /\{item\.note \? yourNote : null\}\s*<Words [^>]*\/>\s*\{item\.note \? null : yourNote\}/)
})
