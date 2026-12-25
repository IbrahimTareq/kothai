// Here and not in the repo's test/mobile, as with queries.test.ts: it runs the
// installed React Query, and passed only where the app had been installed too.
//
// A chat about one save carries it with each question, and its list is that
// save's alone.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { parseHTML } from 'linkedom'
import type { createElement as CreateElement } from 'react'

const stubs: Record<string, Record<string, unknown>> = {}
Object.assign(globalThis, { stubs })
const data = new URL('../src/lib/data.ts', import.meta.url)

registerHooks({
  resolve(specifier, context, next) {
    const stub = stubs[specifier]
    if (stub) {
      const source = Object.keys(stub)
        .map(name => `export const ${name} = globalThis.stubs[${JSON.stringify(specifier)}].${name}`)
        .join('\n')
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
    }
    if (/^react(\/|$)/.test(specifier)) return next(specifier, { ...context, parentURL: import.meta.url })
    // Installed with the app only: one copy, the app's, for the test and data.ts.
    if (specifier.startsWith('@tanstack/')) return next(specifier, { ...context, parentURL: data.href })
    if (specifier.startsWith('.') && context.parentURL?.includes('/apps/mobile/src/'))
      for (const end of ['.tsx', '.ts']) {
        const url = new URL(specifier + end, context.parentURL)
        if (existsSync(url)) return next(url.href, context)
      }
    return next(specifier, context)
  },
})

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, { window: globalThis, document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement } = await import('react')
const h = createElement as typeof CreateElement
const { createRoot } = await import('react-dom/client')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')

const asked: object[] = []
const lists: object[] = []
const api = {
  ask: async (body: object) => {
    asked.push(body)
    return { chatId: 'c1' }
  },
  chats: async (o: object) => {
    lists.push(o)
    return { chats: [], next: null, total: 0 }
  },
}
Object.assign(stubs, {
  'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
  'expo-router/react-navigation': { useIsFocused: () => true },
  './account': { useAccount: () => ({ api }) },
  '../ui/Notice': { useNotice: () => () => {} },
})
const { useChats } = await import('../src/lib/data.ts')
const { useChat } = await import('../src/lib/useChat.ts')

async function render(hook: () => unknown) {
  const client = new QueryClient()
  let got: unknown
  const Probe = () => {
    got = hook()
    return null
  }
  const view = createRoot(document.createElement('div'))
  await act(async () => view.render(h(QueryClientProvider, { client }, h(Probe))))
  return { now: () => got, unmount: () => act(async () => view.unmount()).then(() => client.clear()) }
}

test('a chat about one save says so with every question', async () => {
  const shown = await render(() => useChat('new', 'talk'))
  const ask = (q: string) => act(async () => (shown.now() as ReturnType<typeof useChat>).ask(q))
  await ask('What about sleep?')
  await ask('And coffee?')
  assert.deepEqual(asked, [
    { question: 'What about sleep?', chatId: null, itemId: 'talk' },
    { question: 'And coffee?', chatId: 'c1', itemId: 'talk' },
  ])
  await shown.unmount()
})

test('a chat about everything names no save', async () => {
  asked.length = 0
  const shown = await render(() => useChat('new'))
  await act(async () => (shown.now() as ReturnType<typeof useChat>).ask('What?'))
  assert.deepEqual(asked, [{ question: 'What?', chatId: null }])
  await shown.unmount()
})

test('a save lists its own chats, and Ask lists them all', async () => {
  const shown = await render(() => [useChats(), useChats('talk')])
  await act(async () => new Promise(r => setTimeout(r, 5)))
  assert.deepEqual(lists, [
    { cursor: undefined, limit: 30, item: undefined },
    { cursor: undefined, limit: 30, item: 'talk' },
  ])
  await shown.unmount()
})
