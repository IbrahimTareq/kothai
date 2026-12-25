// What the screens read from the server, with the real React Query: similar
// cards take edits, deletes and the changes feed as the list's do, and a save
// opened at a citation shows what is known of it while its passages come.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { parseHTML } from 'linkedom'
import type { Item } from '@kothai/api'
import type { createElement as CreateElement } from 'react'

const stubs: Record<string, Record<string, unknown>> = {}
Object.assign(globalThis, { stubs })
const data = new URL('../../apps/mobile/src/lib/data.ts', import.meta.url)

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

const card = (id: string, more: Partial<Item> = {}) =>
  ({ id, type: 'link', title: id, tags: [], createdAt: '2026-12-20T00:00:00.000Z', ...more }) as Item
let changes = { cursor: 'b', items: [] as Item[], deleted: [] as string[], pending: 0, spacesChanged: false }
const api = {
  items: async () => ({
    items: [card('a')],
    next: null,
    first: { total: 1, facets: { types: {}, sources: {} }, pending: 0, since: 'a' },
  }),
  similar: async () => ({ items: [card('b')] }),
  changes: async () => changes,
  updateItem: async (id: string, patch: object) => ({ item: { ...card(id), ...patch } }),
  deleteItem: async () => ({}),
  // Never answers: what shows meanwhile is the placeholder.
  item: () => new Promise(() => {}),
}

Object.assign(stubs, {
  'react-native': {
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
  },
  'expo-router/react-navigation': { useIsFocused: () => true },
  './account': { useAccount: () => ({ api }) },
  '../ui/Notice': { useNotice: () => () => {} },
})

const { useItem, useItemActions, useItems } = await import('../../apps/mobile/src/lib/data.ts')

const q = { q: 'pasta' }
const similarTitles = (client: InstanceType<typeof QueryClient>) =>
  (client.getQueryData(['similar', q]) as { pages: { items: Item[] }[] } | undefined)?.pages[0].items.map(i => i.title)
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

async function render(client: InstanceType<typeof QueryClient>, hook: () => unknown) {
  let got: unknown
  const Probe = () => {
    got = hook()
    return null
  }
  const view = createRoot(document.createElement('div'))
  await act(async () => view.render(h(QueryClientProvider, { client }, h(Probe))))
  return { now: () => got, unmount: () => act(async () => view.unmount()) }
}

test('a similar card is told by the changes feed, takes an edit, and goes when deleted', async () => {
  const client = new QueryClient()
  changes = { ...changes, items: [card('b', { title: 'Changed elsewhere' })] }
  const shown = await render(client, () => ({ list: useItems(q), actions: useItemActions('b') }))
  try {
    await act(() => wait(50))
    assert.deepEqual(similarTitles(client), ['b'])
    // The feed is first asked 300 ms after the list is ready.
    await act(() => wait(400))
    assert.deepEqual(similarTitles(client), ['Changed elsewhere'])
    const { actions } = shown.now() as { actions: ReturnType<typeof useItemActions> }
    await act(() => actions.update.mutateAsync({ note: 'n', tags: [] }).then(() => {}))
    // updateItem's answer is the card as the server now has it.
    assert.deepEqual(similarTitles(client), ['b'])
    assert.equal((client.getQueryData(['similar', q]) as { pages: { items: Item[] }[] }).pages[0].items[0].note, 'n')
    await act(() => actions.remove.mutateAsync().then(() => {}))
    assert.deepEqual(similarTitles(client), [])
  } finally {
    await shown.unmount()
    client.clear()
  }
})

test('a save opened at a citation shows what was fetched of it before, while its passages come', async () => {
  const client = new QueryClient()
  client.setQueryData(['item', 'a'], { ...card('a'), text: 'The saved text.' })
  const shown = await render(client, () => useItem('a', true))
  try {
    const { data, isPlaceholderData } = shown.now() as ReturnType<typeof useItem>
    assert.equal(isPlaceholderData, true)
    assert.equal(data?.text, 'The saved text.')
  } finally {
    await shown.unmount()
    client.clear()
  }
})

test('a similar request that fails settles at once', async () => {
  const client = new QueryClient()
  const kept = api.similar
  api.similar = async () => {
    throw new Error('down')
  }
  const shown = await render(client, () => useItems(q))
  try {
    await act(() => wait(100))
    const list = shown.now() as ReturnType<typeof useItems>
    assert.equal(list.similarPending, false, 'not retried for seconds')
    assert.deepEqual(list.similar, [])
  } finally {
    api.similar = kept
    await shown.unmount()
    client.clear()
  }
})
