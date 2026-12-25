// The wall under a search: exact matches first, then what is only similar in
// meaning. Wall is mounted for real; FlashList and React Native are stood in
// for, as plain elements that draw what they are given.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import type { createElement as CreateElement, ReactElement, ReactNode } from 'react'
import ts from 'typescript'

type Props = Record<string, unknown> & { children?: ReactNode }

const stubs: Record<string, Record<string, unknown>> = {}
Object.assign(globalThis, { stubs })

// As in reading.test.ts: Node strips types but not JSX, and wants extensions.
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
    if (specifier.startsWith('.') && context.parentURL?.includes('/apps/mobile/src/'))
      for (const end of ['.tsx', '.ts', '/index.ts']) {
        const url = new URL(specifier + end, context.parentURL)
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
const h = createElement as typeof CreateElement

const host =
  (tag: string) =>
  ({ children }: Props) =>
    h(tag, null, children)
const nothing = () => null
type ListProps = {
  data: { id: string }[]
  renderItem: (row: { item: { id: string } }) => ReactNode
  ListHeaderComponent: ReactElement
  ListEmptyComponent: ReactElement
  ListFooterComponent: ReactElement | null
}

Object.assign(stubs, {
  'react-native': {
    StyleSheet: { hairlineWidth: 1 },
    View: host('div'),
    Text: host('span'),
    ScrollView: host('section'),
    Pressable: host('button'),
    RefreshControl: nothing,
    ActivityIndicator: () => h('i', null, 'More'),
    Linking: {},
    BackHandler: {},
    useColorScheme: () => 'dark',
    useWindowDimensions: () => ({ width: 400, height: 900 }),
  },
  'react-native-gesture-handler': { ScrollView: host('section') },
  '@shopify/flash-list': {
    FlashList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent, ListFooterComponent }: ListProps) =>
      h(
        'div',
        null,
        ListHeaderComponent,
        data.length ? data.map(item => h('div', { key: item.id }, renderItem({ item }))) : ListEmptyComponent,
        ListFooterComponent,
      ),
  },
  './Icon': { Icon: () => null },
  './PickBar': { PickBar: nothing },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
  './Card': { Card: ({ item }: { item: { id: string } }) => h('b', null, `card ${item.id}`) },
  './Picture': { Picture: nothing },
  './controls': { Button: nothing, Message: ({ title }: { title: string }) => h('p', null, title) },
  './Skeleton': { Skeleton: () => h('i', null, 'Loading') },
})

const { Wall } = await import('../../apps/mobile/src/ui/Wall.tsx')

const save = (id: string) => ({ id })
const list = (more: object) => ({
  query: { q: 'pasta' },
  items: [],
  similar: [],
  similarPending: false,
  isError: false,
  isPending: false,
  isPlaceholderData: false,
  isFetchingNextPage: false,
  ...more,
})

async function read(more: object): Promise<string> {
  const root = document.createElement('div')
  const view = createRoot(root)
  await act(async () =>
    view.render(
      h(Wall, { list: list(more) as never, header: h('h1', null, 'Everything'), empty: h('p', null, 'Nothing found') }),
    ),
  )
  const text = root.textContent ?? ''
  await act(async () => view.unmount())
  return text
}

test('exact results render before similar arrives', async () => {
  const text = await read({ items: [save('a')], similarPending: true })
  assert.match(text, /card a/)
  assert.doesNotMatch(text, /Similar in meaning|Nothing found/)
})

test('similar shows below the exact matches, under its own header', async () => {
  const text = await read({ items: [save('a')], similar: [save('b')] })
  assert.match(text, /card a.*Similar in meaning.*card b/)
})

test('a search with nothing exact waits for similar before saying nothing matches', async () => {
  const waiting = await read({ similarPending: true })
  assert.match(waiting, /Loading/)
  assert.doesNotMatch(waiting, /Nothing found/)
  const found = await read({ similar: [save('b')] })
  assert.match(found, /Everything.*Similar in meaning.*card b/)
  assert.doesNotMatch(found, /Nothing found/)
  assert.match(await read({}), /Nothing found/)
})
