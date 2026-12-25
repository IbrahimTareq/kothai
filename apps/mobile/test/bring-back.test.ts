// Here and not in the repo's test/mobile, as with queries.test.ts: it runs the
// installed React Query, and passed only where the app had been installed too.
//
// The phone's "Worth another look", drawn for real with the real React Query;
// everything that needs a phone is stood in for by plain elements.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import type { createElement as CreateElement, ReactNode } from 'react'
import ts from 'typescript'

type Props = Record<string, unknown> & { children?: ReactNode }
type Host = Element & { props: Props }

const stubs: Record<string, Record<string, unknown>> = {}
Object.assign(globalThis, { stubs })
const data = new URL('../src/lib/data.ts', import.meta.url)

// Node strips types but not JSX and wants extensions, and the app's own React
// would be a second copy beside the one that renders here.
registerHooks({
  resolve(specifier, context, next) {
    const stub = stubs[specifier]
    if (stub) {
      const source = Object.keys(stub)
        .map(name => `export const ${name} = globalThis.stubs[${JSON.stringify(specifier)}].${name}`)
        .join('\n')
      return { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
    }
    // Installed with the app only: one copy, the app's, for the test and the row.
    if (specifier.startsWith('@tanstack/')) return next(specifier, { ...context, parentURL: data.href })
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

const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const h = createElement as typeof CreateElement

const pick = (id: string) => ({
  item: { id, type: 'link', title: `Title ${id}`, thumb: null, createdAt: '2025-06-10T12:00:00.000Z' },
  because: { id: `why-${id}`, title: `New ${id}`, createdAt: '2025-08-20T12:00:00.000Z' },
})
let asked = 0
let week: () => Promise<unknown>
let hiding: () => Promise<unknown>
const hidden: string[] = []
const said: string[] = []
const pushed: unknown[] = []
let wake = (_: string) => {}

const host =
  (tag: string) =>
  ({ children, ...props }: Props) =>
    h(tag, { ref: (node: Element | null) => void (node && Object.assign(node, { props })) }, children)
Object.assign(stubs, {
  'react-native': {
    View: host('div'),
    Text: host('span'),
    Pressable: host('button'),
    useColorScheme: () => 'dark',
    AppState: {
      addEventListener: (_: string, on: typeof wake) => {
        wake = on
        return { remove() {} }
      },
    },
  },
  'expo-router': { router: { push: (to: unknown) => pushed.push(to) } },
  './account': {
    useAccount: () => ({
      api: {
        bringBack: () => {
          asked++
          return week()
        },
        hideBringBack: (w: string) => {
          hidden.push(w)
          return hiding()
        },
      },
    }),
  },
  '../ui/Notice': { useNotice: () => (words: string) => said.push(words) },
  './Card': { markOf: () => 'link' },
  './FadeScrollRow': { FadeScrollRow: host('section') },
  './Icon': { Icon: () => null },
  './Picture': { Picture: () => null },
})
const { BringBack } = await import('../src/ui/BringBack.tsx')
const { useBringBack } = await import('../src/lib/useBringBack.ts')
// As the end of a pile draws it (declutter.tsx).
const Row = ({ loaded }: { loaded: boolean }) => h(BringBack, useBringBack(loaded))

async function mount(loaded: boolean, check: (root: Element) => Promise<void>) {
  asked = 0
  hiding = async () => ({ ok: true })
  for (const list of [hidden, said, pushed]) list.length = 0
  const client = new QueryClient()
  const root = document.createElement('div')
  const view = createRoot(root)
  await act(async () => view.render(h(QueryClientProvider, { client }, h(Row, { loaded }))))
  await settle()
  try {
    await check(root)
  } finally {
    await act(async () => view.unmount())
    client.clear()
  }
}
const settle = () => act(() => new Promise<void>(done => setTimeout(done, 10)))
const give = (ids: string, monday = '2026-12-21') => {
  week = async () => ({ week: monday, picks: ids.split(' ').map(pick) })
}
const press = async (root: Element, words: string) => {
  const button = [...root.querySelectorAll('button')].find(b => b.textContent?.includes(words)) as unknown as Host
  await act(async () => void (button.props.onPress as () => void)())
  await settle()
}

test('three saves with their reasons', async () => {
  give('a b c')
  await mount(true, async root => {
    assert.match(root.textContent ?? '', /Worth another look.*Title a.*New a.*Title b.*Title c/)
    await press(root, 'Title b')
    assert.deepEqual(pushed, [{ pathname: '/item/[id]', params: { id: 'b' } }])
    const tile = [...root.querySelectorAll('button')].at(-1) as unknown as Host
    assert.match(String(tile.props.accessibilityLabel), /^Title c\. Like “New c”, saved 20 Aug/)
  })
})

test('an older server shows nothing, says nothing, and is asked once', async () => {
  week = async () => {
    throw Object.assign(new Error('not found'), { status: 404 })
  }
  await mount(true, async root => {
    assert.equal(root.textContent, '')
    assert.deepEqual([asked, said], [1, []])
  })
})

test('nothing is asked before the library has loaded', async () => {
  give('a')
  await mount(false, async () => assert.equal(asked, 0))
})

test('Hide takes the row away and names its week, and a failure brings it back', async () => {
  give('a')
  await mount(true, async root => {
    await press(root, 'Hide')
    assert.deepEqual([root.textContent, hidden], ['', ['2026-12-21']])
  })
  await mount(true, async root => {
    hiding = async () => {
      throw new Error('No network')
    }
    await press(root, 'Hide')
    assert.match(root.textContent ?? '', /Title a/)
    assert.deepEqual(said, ['Not hidden. No network'])
  })
})

test('coming back to the app asks again', async () => {
  give('a')
  await mount(true, async root => {
    give('d', '2026-12-28')
    await act(async () => wake('active'))
    await settle()
    assert.match(root.textContent ?? '', /Title d/)
    assert.equal(asked, 2)
  })
})
