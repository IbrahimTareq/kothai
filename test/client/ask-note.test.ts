// The line under Ask's composer while it finds by words only. It said "Keyword
// search only" for both reasons, so a library being indexed for a model just
// connected looked like a setting that had not worked.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { parseHTML } from 'linkedom'

// The app's imports leave the extension to Vite.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (e) {
      if (!specifier.startsWith('.')) throw e
      return next(`${specifier}.ts`, context)
    }
  },
})

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useStatusPoll } = await import('../../apps/web/data/useStatusPoll.ts')

let embed = 'off'
let keywordOnly = true
globalThis.fetch = (async () => {
  const ready = { state: 'ready', message: '' }
  return new Response(
    JSON.stringify({
      roles: { llm: ready, embed: { state: embed, message: '' }, vision: ready },
      aggregate: { state: 'ready', progress: 1, message: '' },
      configured: true,
      account: { email: 'me@example.com', owner: true },
      count: 0,
      ai: { upgradeNeeded: false, keywordOnly },
      backupFailure: null,
    }),
  )
}) as typeof globalThis.fetch

test('Ask says it is indexing only when a model is there to index for', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let note: string | undefined
  const Probe = () => {
    note = useStatusPoll().askNote
    return null
  }
  const root = createRoot(document.getElementById('root') as unknown as Element)
  await act(async () => root.render(createElement(Probe)))
  assert.equal(note, 'Keyword search only')

  embed = 'ready'
  await act(async () => mock.timers.tick(4000))
  assert.equal(note, 'Indexing your library. Ask matches words only until it’s done.')

  keywordOnly = false
  await act(async () => mock.timers.tick(4000))
  assert.equal(note, '')
  await act(async () => root.unmount())
  mock.timers.reset()

  const view = readFileSync(new URL('../../apps/web/views/Core.tsx', import.meta.url), 'utf8')
  assert.match(view, /\{askNote && !llmOff && <p className="ask-note eyebrow">\{askNote\}<\/p>\}/)
})
