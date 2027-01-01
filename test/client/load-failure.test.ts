// A server that cannot be reached looked like an empty library: Everything was
// a title on a blank page, a space said "Nothing here yet", and the app itself
// stayed on "Starting…" (Hallmark audit, 2026-12-24).
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import ts from 'typescript'

registerHooks({
  resolve(specifier, context, next) {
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

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { renderToStaticMarkup } = await import('react-dom/server')
const { GalleryView } = await import('../../apps/web/views/Gallery.tsx')
const { useStatusPoll } = await import('../../apps/web/data/useStatusPoll.ts')

const board = (more: object) =>
  renderToStaticMarkup(
    createElement(GalleryView, {
      nav: 'all',
      view: 'grid4',
      search: '',
      slots: [],
      similar: [],
      total: 0,
      ready: false,
      failed: false,
      pendingTotal: 0,
      pendingEta: null,
      galFilter: [],
      facets: { types: {}, sources: {} },
      spaces: [],
      ...more,
    } as unknown as Parameters<typeof GalleryView>[0]),
  )

test('Everything says it could not load, and offers another try', () => {
  const html = board({ failed: true })
  assert.match(html, /role="alert"[^>]*><p>Couldn’t load your saves<\/p><button[^>]*>Try again</)
  assert.doesNotMatch(html, /Nothing added yet/)
})

test('a board still loading, or loaded empty, is not a failure', () => {
  assert.doesNotMatch(board({}), /Couldn/)
  assert.match(board({ ready: true }), /Nothing added yet/)
})

// A search its words missed showed "Nothing matches" over what its meaning found.
test('a search found only by meaning shows that section, not an empty board', () => {
  const html = board({ ready: true, search: 'that pasta thing', similar: [{ id: 's1', type: 'note', tags: [] }] })
  assert.match(html, /<h2[^>]*>Similar in meaning<\/h2>/)
  assert.doesNotMatch(html, /Nothing matches/)
  assert.doesNotMatch(board({ ready: true, search: 'that pasta thing' }), /Similar in meaning/)
})

test('a search with nothing exact says nothing matches only once similar has answered', () => {
  assert.doesNotMatch(board({ ready: true, search: 'pasta', similarPending: true }), /Nothing matches/)
  assert.match(board({ ready: true, search: 'pasta', similarPending: false }), /Nothing matches/)
})

test('the first status poll that fails is said, until one succeeds', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let up = false
  const ready = { state: 'ready', message: '' }
  globalThis.fetch = (async () => {
    if (!up) throw new TypeError('offline')
    return new Response(
      JSON.stringify({
        roles: { llm: ready, embed: ready, vision: ready },
        aggregate: { state: 'ready', progress: 1, message: '' },
        configured: true,
        account: { email: 'me@example.com', owner: true },
        count: 0,
        ai: { upgradeNeeded: false, keywordOnly: false },
        backupFailure: null,
      }),
    )
  }) as typeof globalThis.fetch
  let poll: ReturnType<typeof useStatusPoll> | undefined
  const Probe = () => {
    poll = useStatusPoll()
    return null
  }
  const settle = () => act(async () => new Promise(r => setImmediate(r)))
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  await settle()
  assert.deepEqual([poll?.unreachable, poll?.needsSetup], [true, null])
  up = true
  await act(async () => mock.timers.tick(2200))
  await settle()
  assert.deepEqual([poll?.unreachable, poll?.needsSetup], [false, false])
  await act(async () => root.unmount())
  mock.timers.reset()
})
