// What a save names, on its card: rendered for real where nothing has to be
// pressed, and removal read from its hook (the hook needs the whole app).
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith('/ui/Dialog'))
      return { url: 'data:text/javascript,export const Dialog = p => p.children', shortCircuit: true }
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

const place = { id: 1, kind: 'place', name: 'Al Baik', city: 'Madinah', details: { what: 'fast food' } }
const nabidh = { id: 2, kind: 'recipe', name: 'Nabidh', city: null, details: { ingredients: ['7 dates'] } }
const item = (more: object) => ({
  id: 'a',
  ts: 0,
  type: 'link',
  tags: [],
  title: 'Food',
  url: 'https://www.instagram.com/reel/x/',
  ...more,
})
const expanded = (more: object) =>
  render('views/Expanded.tsx', 'ExpandedView', { item: item(more), spaces: [], onClose() {} })

test('the open item lists its finds above its tags, a place with its way to Google Maps', async () => {
  const html = await expanded({ found: [place, nabidh] })
  const at = ['1 place', 'Al Baik', 'fast food · Madinah', '1 recipe', 'Nabidh', '7 dates', 'Tags'].map(w =>
    html.indexOf(w),
  )
  assert.ok(!at.includes(-1), String(at))
  assert.deepEqual(
    at,
    [...at].sort((a, b) => a - b),
  )
  assert.match(
    html,
    /href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=Al\+Baik\+fast\+food%2C\+Madinah"/,
  )
  assert.match(html, /aria-label="Remove Al Baik"/)
  assert.match(html, /The post doesn’t show the steps\./)
})

test('a film shows its poster and plot, with its way to IMDb', async () => {
  const details = { year: '2016', rating: '7.2', plot: 'A father.', imdb: 'tt2671706', poster: '/api/v1/files/p' }
  const html = await expanded({ found: [{ id: 3, kind: 'film', name: 'Fences', city: null, details }] })
  for (const w of ['2016 · IMDb 7.2', 'A father.', 'src="/api/v1/files/p"', 'https://www.imdb.com/title/tt2671706/'])
    assert.ok(html.includes(w), w)
})

test('a save that names nothing has no heading for it', async () => {
  for (const found of [[], undefined]) assert.doesNotMatch(await expanded({ found }), /exp-find/)
})

test('a tile says how many, whatever kind of tile it is', async () => {
  for (const more of [
    {},
    { type: 'video' },
    { url: 'https://a.example/x' },
    { type: 'pdf', url: null },
    { type: 'note' },
  ])
    assert.match(
      await render('components/CardBody.tsx', 'CardInner', { item: item({ ...more, found: [place, nabidh] }) }),
      /<div class="card-found">1 place · 1 recipe<\/div>/,
      JSON.stringify(more),
    )
})

// Undo pressed before the removal had landed could reach the server first, and
// the find then stayed removed under a card that showed it.
test('Undo waits for the removal, and a failure is said', () => {
  const src = readFileSync(new URL('../../apps/web/app/useItemWrites.tsx', import.meta.url), 'utf8')
  const fn = src.slice(src.indexOf('const removeFind ='), src.indexOf('\n  }\n', src.indexOf('const removeFind =')))
  assert.match(fn, /gone\s*\.then\(\(\) => API\.restoreFound/)
  assert.match(fn, /Could not remove/)
  assert.match(fn, /Could not put back/)
})
