// The phone shows what the web lets you read and mark: key points, a PDF's text
// and your highlights. The item screen is mounted for real; React Native and
// everything that needs a phone is stood in for, as plain elements that keep
// their props.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import type { createElement as CreateElement, ReactNode, Ref } from 'react'
import ts from 'typescript'
import { transcriptOf } from '@kothai/api/transcript'

type Props = Record<string, unknown> & { children?: ReactNode; ref?: Ref<unknown>; style?: unknown }
type Host = Element & { props: Props; y?: number }

const stubs: Record<string, Record<string, unknown>> = {}
Object.assign(globalThis, { stubs })

// Node strips types but not JSX and wants extensions, and the app's own React
// would be a second copy beside the one that renders here.
registerHooks({
  resolve(specifier, context, next) {
    const stub = stubs[specifier]
    if (stub) {
      const source = Object.keys(stub)
        .map(name => {
          const from = `globalThis.stubs[${JSON.stringify(specifier)}].${name}`
          return name === 'default' ? `export default ${from}` : `export const ${name} = ${from}`
        })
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
const { act, createElement, useMemo } = await import('react')
const { createRoot } = await import('react-dom/client')

let scheme: 'light' | 'dark' = 'dark'
let detail: Record<string, unknown> = {}
const scrolled: { y: number }[] = []
const opened: string[] = []
let piles = false
let partly = false
let asksForPiles: boolean[] = []
let asked: { body?: string; onConfirm?: () => void } = {}
let beside = ['a']
let params: Record<string, string> = { id: 'a' }
let withPassages: boolean[] = []
const deleted: string[] = []
const notes: string[] = []
let noteFails = false
let fetchingSlides = false
const links: string[] = []
const ran: string[] = [] // in the page a video plays in
let inFront = true
let goBack = () => false // the phone's own Back
const removedFinds: string[] = []
let pager: { onBegin: (page: number) => void; onTurn: (page: number) => void }

const host =
  (tag: string) =>
  ({ children, ref, ...props }: Props) =>
    (createElement as typeof CreateElement)(
      tag,
      {
        ref: (node: Host | null) => {
          if (!node) return
          Object.assign(node, {
            props,
            scrollTo: (to: { y: number }) => scrolled.push(to),
            injectJavaScript: (js: string) => ran.push(js),
            measureLayout: (_in: unknown, done: (x: number, y: number) => void) => done(0, node.y ?? 0),
          })
          if (typeof ref === 'function') return ref(node)
          if (ref) ref.current = node
        },
      },
      children,
    )
const nothing = () => null
// The phone's audio, as expo-audio hands it over: a new player for each source.
interface FakePlayer {
  source: { uri: string } | null
  did: string[]
}
let players: FakePlayer[] = []
let status = { currentTime: 0, duration: 0, playing: false, error: null as string | null }
const pushed: object[] = []
let pastChats: object[] = []
const modes: object[] = []
const transcribed: string[] = []
const refusal: Error | null = null
const all = (...names: string[]) => Object.fromEntries(names.map(n => [n, nothing]))

Object.assign(stubs, {
  'react-native': {
    View: host('div'),
    Text: host('span'),
    ScrollView: host('section'),
    Pressable: host('button'),
    TextInput: host('textarea'),
    ActivityIndicator: nothing,
    BackHandler: {
      addEventListener: (_: string, back: () => boolean) => {
        goBack = back
        return { remove: () => {} }
      },
    },
    Platform: { OS: 'android' },
    StyleSheet: { hairlineWidth: 1, absoluteFill: {} },
    Linking: { openURL: async (url: string) => links.push(url) },
    useColorScheme: () => scheme,
    useWindowDimensions: () => ({ width: 400, height: 900 }),
  },
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
  'react-native-reanimated': {
    default: { View: host('div') },
    useSharedValue: (value: unknown) => ({ get: () => value, set: () => {} }),
    useAnimatedStyle: () => ({}),
  },
  'react-native-webview': { WebView: host('main') },
  'expo-file-system': all('Directory', 'File', 'Paths'),
  'react-native-gesture-handler': { ScrollView: host('section') },
  'expo-router': {
    router: { push: (to: object) => pushed.push(to) },
    Stack: { Screen: nothing },
    useLocalSearchParams: () => params,
    useIsFocused: () => inFront,
  },
  '../../../modules/kothai-share': all('openFile'),
  '../../lib/account': {
    // A new `api` each render, as the app's is.
    useAccount: () => ({
      at: { server: 'https://my.kothai', token: 'k' },
      api: {
        markOpened: async (id: string) => {
          opened.push(id)
          return { ok: true }
        },
      },
    }),
  },
  '../../lib/data': {
    useItem: (_id: string, passages = false) => {
      withPassages.push(passages)
      return { data: detail, isPlaceholderData: partly }
    },
    useItemActions: (id: string) => ({
      update: {
        mutateAsync: async ({ note }: { note: string }) => {
          if (noteFails) throw new Error('No network')
          notes.push(note)
        },
      },
      slides: { isIdle: false, isPending: fetchingSlides },
      reread: { mutate: () => {} },
      look: { isPending: false, mutate: () => {} },
      remove: { mutate: () => deleted.push(id) },
      removeFind: (f: { name: string }) => removedFinds.push(f.name),
      transcribe: {
        isPending: false,
        error: refusal,
        mutate: () => transcribed.push(id),
      },
    }),
    useBeside: (id: string) => ({ ids: beside, at: beside.indexOf(id) }),
    useSpaces: () => ({ data: [] }),
    useHasPiles: (loaded: boolean) => {
      asksForPiles.push(loaded)
      return piles
    },
  },
  '../../lib/picture': {
    pictureSource: (_at: unknown, path: string) =>
      path.startsWith('/') ? { uri: `https://my.kothai${path}` } : undefined,
  },
  '../lib/picture': all('pictureSource'),
  'expo-audio': {
    useAudioPlayer: (source: FakePlayer['source']) => {
      const player = useMemo(() => {
        const made: FakePlayer = { source, did: [] }
        if (source) players.push(made)
        return Object.assign(made, {
          play: () => made.did.push('play'),
          pause: () => made.did.push('pause'),
          seekTo: async (s: number) => void made.did.push(`seek ${s}`),
          setActiveForLockScreen: (on: boolean, about: { title: string }) => made.did.push(`lock ${on} ${about.title}`),
        })
      }, [source?.uri])
      return player
    },
    useAudioPlayerStatus: () => status,
    setAudioModeAsync: async (mode: object) => void modes.push(mode),
  },
  './ChatRow': { ChatRow: ({ chat }: { chat: { title: string } }) => createElement('p', null, chat.title) },
  '../lib/data': { useChats: () => ({ data: { pages: [{ chats: pastChats }] } }) },
  '../../ui/BottomSheet': all('BottomSheet'),
  './BottomSheet': { BottomSheet: ({ visible, children }: Props) => (visible ? children : null) },
  './Confirm': {
    useConfirm: () => (question: typeof asked) => {
      asked = question
    },
  },
  '../../ui/controls': { ...all('Field', 'Message'), Button: host('i') },
  '../../ui/Header': {
    Bar: ({ children, title, onBack }: Props & { title?: string }) =>
      createElement('header', null, title, onBack ? 'back to the card' : null, children),
  },
  '../../ui/Notice': { useNotice: () => nothing },
  './Notice': { useNotice: () => nothing },
  './controls': {
    Field: nothing,
    Button: host('i'),
    Chip: host('i'),
    IconButton: host('i'),
    Row: host('i'),
    Round: host('i'),
  },
  './Wave': all('Wave'),
  '../lib/useVoice': {
    useVoice: ({ onText }: { onText: (text: string) => void }) => ({
      available: true,
      listening: false,
      start: () => onText('For the kitchen'),
      finish: nothing,
    }),
  },
  '../../ui/Pager': {
    Pager: ({ children, ...props }: Omit<Props, 'children'> & typeof pager & { children: () => ReactNode }) => {
      pager = props
      return children()
    },
    Page: ({ children }: Props) => children,
  },
  '../../ui/Picture': all('Picture'),
  '../../ui/Working': { Working: ({ on }: { on: string }) => createElement('em', null, on) },
  '../../ui/PullAgain': {
    PullAgain: ({ children }: { children: (pan: null, hold: () => void) => ReactNode }) => children(null, () => {}),
  },
  '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries: () => {} }) },
  './Picture': all('Picture'),
  './Icon': all('Icon'),
  '../../ui/Icon': all('Icon'),
  '../../ui/Skeleton': all('Skeleton'),
  './Spaces': all('SpacePicker'),
})
// The same, as the components ask for it.
Object.assign(stubs['../lib/data'], stubs['../../lib/data'])

const { default: ItemScreen } = await import('../../apps/mobile/src/app/item/[id].tsx')

// Draws the mounted screen again, with whatever `detail` is now.
let rerender = () => {}
async function mount(full: object, check: (root: Element) => void | Promise<void>): Promise<void> {
  detail = {
    id: 'a',
    type: 'link',
    url: 'https://a.example',
    title: 'Title',
    note: '',
    summary: 'The gist.',
    tags: [],
    slides: [],
    points: [],
    highlights: [],
    text: null,
    textSource: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...full,
  }
  const root = document.createElement('div')
  const view = createRoot(root)
  rerender = () => view.render(createElement(ItemScreen))
  await act(async () => rerender())
  try {
    await check(root)
  } finally {
    await act(async () => view.unmount())
  }
}

const hosts = (root: Element) => ([...root.querySelectorAll('*')] as Host[]).filter(h => h.props)
const style = (of: unknown): Record<string, unknown> =>
  Array.isArray(of) ? Object.assign({}, ...of.map(style)) : ((of as Record<string, unknown>) ?? {})
const marked = (root: Element, colour: string) =>
  hosts(root)
    .filter(h => style(h.props.style).backgroundColor === colour)
    .map(h => h.textContent)
// Where each string first stands in what is read, top to bottom.
const inOrder = (root: Element, words: string[]) => {
  const at = words.map(w => root.textContent?.indexOf(w) ?? -1)
  assert.ok(!at.includes(-1), `missing: ${words.filter((_, i) => at[i] === -1)}`)
  assert.deepEqual(
    at,
    [...at].sort((a, b) => a - b),
    words.join(' < '),
  )
}
const hl = (id: string, quote: string, start: number | null) => ({
  id,
  quote,
  start,
  end: start === null ? null : start + quote.length,
  page: null,
})

const labelled = (root: Element, label: string) =>
  hosts(root).find(h => h.props?.label === label || h.props?.accessibilityLabel === label)
const press = async (root: Element, label: string) => {
  const it = labelled(root, label)
  assert.ok(it, `nothing called ${label}`)
  await act(async () => (it.props.onPress as () => void)())
}
// Opens a line of the card, whatever it says it holds: "Key points, 2".
const unfold = async (root: Element, title: string) => {
  const line = hosts(root).find(h => String(h.props.accessibilityLabel ?? '').split(', ')[0] === title)
  assert.ok(line, `no line called ${title}`)
  await act(async () => (line.props.onPress as () => void)())
}

const article =
  'First paragraph.\n\nSome **bold words** and `some code` in [a link](https://b.example).\n\n- a list item'
const range = (quote: string) => hl(quote, quote, article.indexOf(quote))

test('key points show under the gist', async () => {
  await mount({ points: ['Point one', 'Point two'], textSource: 'article', text: 'Body.' }, async root => {
    // The count with its line: a bare '2' was found in the date once 2026 was last year.
    inOrder(root, ['The gist.', 'Key points2', 'Body.'])
    assert.ok(!root.textContent?.includes('Point one'), 'a line until it is opened')
    await unfold(root, 'Key points')
    inOrder(root, ['The gist.', 'Point one', 'Point two', 'Body.'])
  })
})

test("a PDF's text shows with page markers", async () => {
  const pdf = { type: 'pdf', url: null, textSource: 'file' }
  await mount({ ...pdf, text: 'Alpha.\n\nBeta.\fGamma.' }, root => {
    inOrder(root, ['Page 1', 'Alpha.', 'Beta.', 'Page 2', 'Gamma.'])
    assert.equal(root.textContent?.split('Page 1').length, 2, 'once a page, not once a paragraph')
  })
  // Read before pages were kept: no page is known, so none is claimed.
  await mount({ ...pdf, text: 'Alpha.\n\nBeta.' }, root => {
    inOrder(root, ['Alpha.', 'Beta.'])
    assert.doesNotMatch(root.textContent ?? '', /Page \d/)
  })
})

test('highlighted words are drawn with the highlight colour', async () => {
  const highlights = ['paragraph', 'bold', 'some code', 'link', 'list'].map(range)
  for (const [mode, colour] of [
    ['dark', 'rgba(255,255,255,0.16)'],
    ['light', 'rgba(17,17,17,0.10)'],
  ] as const) {
    scheme = mode
    await mount({ textSource: 'article', text: article, highlights }, root => {
      assert.deepEqual(marked(root, colour), ['paragraph', 'bold', 'some code', 'link', 'list'])
      assert.match(root.textContent ?? '', /Some bold words and some code in a link\./)
    })
  }
  scheme = 'dark'
  await mount(
    { type: 'pdf', url: null, textSource: 'file', text: 'One.\fTwo words.', highlights: [hl('h', 'words', 9)] },
    root => assert.deepEqual(marked(root, 'rgba(255,255,255,0.16)'), ['words']),
  )
})

test("the note section is followed by the item's highlights", async () => {
  const highlights = [hl('1', 'kept words', 0), hl('2', 'gone words', null)]
  const text = { textSource: 'article', text: 'kept words stay.' }
  await mount({ ...text, note: 'My own note', highlights }, async root => {
    await unfold(root, 'Highlights')
    inOrder(root, [
      'Your note',
      'My own note',
      'The gist.',
      'Highlights',
      'gone words',
      'No longer',
      'kept words stay.',
    ])
  })
  // With no note there is a line to add one.
  await mount({ ...text, highlights, tags: ['reading'] }, async root => {
    await unfold(root, 'Highlights')
    inOrder(root, ['The gist.', 'Highlights', 'gone words', 'Your note', 'kept words stay.'])
  })
  await mount(text, root => assert.doesNotMatch(root.textContent ?? '', /Highlights/))
})

test('a listed quote reads as words, not as Markdown', async () => {
  const text = 'Read [the words](https://b.example) \\(see below\\).'
  const highlights = [hl('1', text.slice(text.indexOf('['), -1), text.indexOf('['))]
  await mount({ textSource: 'article', text, highlights }, async root => {
    await unfold(root, 'Highlights')
    const row = hosts(root).find(h => h.localName === 'button' && h.textContent?.includes('the words'))
    assert.equal(row?.textContent, 'the words (see below)')
  })
  // A PDF's quote is plain text already: nothing in it is taken for Markdown.
  const pdf = { type: 'pdf', url: null, textSource: 'file', text: '**kwargs** pass.' }
  await mount({ ...pdf, highlights: [hl('1', '**kwargs**', 0)] }, async root => {
    await unfold(root, 'Highlights')
    const row = hosts(root).find(h => h.localName === 'button' && h.textContent?.includes('kwargs'))
    assert.equal(row?.textContent, '**kwargs**')
  })
})

// A raw slice that ends on a link's last word kept its opening "[".
test('a listed quote off a link’s edge reads as the words seen', async () => {
  const text = 'See [the words](https://b.example/x) and more'
  const highlights = [hl('1', text.slice(0, text.indexOf('](')), 0)]
  await mount({ textSource: 'article', text, highlights }, async root => {
    await unfold(root, 'Highlights')
    const row = hosts(root).find(h => h.localName === 'button' && h.textContent?.includes('the words'))
    assert.equal(row?.textContent, 'See the words')
  })
})

test('a listed quote scrolls to its paragraph', async () => {
  // In a list under a quote, where a paragraph's own layout y is its parent's.
  const text = 'Top.\n\n> - deep words here\n\nAfter.'
  const highlights = [hl('1', 'words', text.indexOf('words')), hl('2', 'gone', null)]
  await mount({ textSource: 'article', text, highlights }, async root => {
    await unfold(root, 'Highlights')
    const all = hosts(root)
    const paragraph = all.filter(h => h.localName === 'span' && h.textContent === 'deep words here')[0]
    paragraph.y = 2000
    const column = all.find(h => h.props.onLayout)
    assert.ok(column, 'the column the words are measured in')
    await act(async () => (column.props.onLayout as (e: object) => void)({ nativeEvent: { layout: { y: 300 } } }))
    const quotes = all.filter(h => h.localName === 'button' && h.textContent === 'words')
    await act(async () => (quotes[0].props.onPress as () => void)())
    // A third of the screen above it, so it is not glued under the bar.
    assert.deepEqual(scrolled, [{ y: 2000 }])
    assert.ok(!all.some(h => h.localName === 'button' && h.textContent?.startsWith('gone')), 'nowhere to go')
  })
})

test('opening a save records it once, however often the screen is drawn', async () => {
  await mount({}, () => {})
  opened.length = 0
  const view = createRoot(document.createElement('div'))
  for (let i = 0; i < 3; i++) await act(async () => view.render(createElement(ItemScreen)))
  await act(async () => view.unmount())
  assert.deepEqual(opened, ['a'])
})

test('a swipe opens the save it lands on, not the ones it passes, and Delete is about that one', async () => {
  beside = ['a', 'b', 'c']
  opened.length = 0
  try {
    await mount({}, async root => {
      await act(async () => pager.onBegin(0))
      assert.deepEqual(opened, ['a'], 'the one beside it is only drawn')
      await act(async () => pager.onTurn(1))
      assert.deepEqual(opened, ['a', 'b'])
      await press(root, 'Delete')
      asked.onConfirm?.()
      assert.deepEqual(deleted, ['b'])
    })
  } finally {
    beside = ['a']
  }
})

test('the delete dialog promises a restore only where the server can do one', async () => {
  for (const [can, body] of [
    [true, 'It goes from your library on every device. You can restore it in Settings for 30 days.'],
    [false, 'It goes from your library on every device. This cannot be undone.'],
  ] as const) {
    piles = can
    await mount({}, async root => {
      await press(root, 'Delete')
      assert.equal(asked.body, body)
    })
  }
})

test('the server is asked about piles only once it has answered with the save', async () => {
  for (const waiting of [true, false]) {
    partly = waiting
    asksForPiles = []
    await mount({}, () => {})
    assert.deepEqual([...new Set(asksForPiles)], [!waiting])
  }
})

// A citation tapped in an answer: /item/<id>?passage=<pid>&words=<what it was given>.
const cite = (passage: number, words?: string) => {
  params = { id: 'a', passage: String(passage), ...(words === undefined ? {} : { words }) }
}
const DARK = 'rgba(255,255,255,0.16)'
const underlined = (root: Element) =>
  hosts(root)
    .filter(
      h => style(h.props.style).textDecorationLine === 'underline' && style(h.props.style).backgroundColor === DARK,
    )
    .map(h => h.textContent)
const passage = (id: number, text: string, at: number | null, kind = 'body') => ({
  id,
  kind,
  text,
  at,
  page: null,
  foundId: null,
})
const layOut = async (root: Element, y: number) => {
  const column = hosts(root).find(h => h.props.onLayout)
  assert.ok(column, 'the column the words are measured in')
  await act(async () => (column.props.onLayout as (e: object) => void)({ nativeEvent: { layout: { y } } }))
}
const essay = 'Top.\n\nMiddle words.\n\nThe cited words are here.\n\nAfter.'

test('a citation marks its passage in the article and scrolls to it', async () => {
  cite(7, 'The cited words')
  scrolled.length = 0
  try {
    const at = essay.indexOf('The cited')
    const passages = [passage(7, 'The cited words are here.', at)]
    await mount({ textSource: 'article', text: essay, passages }, async root => {
      assert.deepEqual(underlined(root), ['The cited words are here.'])
      const paragraph = hosts(root).find(h => h.localName === 'span' && h.textContent === 'The cited words are here.')
      assert.ok(paragraph)
      paragraph.y = 1500
      scrolled.length = 0
      await layOut(root, 300)
      // Measured once the column is laid out, a third of the screen above it.
      assert.deepEqual(scrolled.at(-1), { y: 1500 })
      assert.doesNotMatch(root.textContent ?? '', /Cited/)
    })
  } finally {
    params = { id: 'a' }
  }
})

test("a citation of a PDF's text is marked where it is", async () => {
  cite(3, 'Two words')
  try {
    const text = 'One.\fTwo words.'
    await mount({ type: 'pdf', url: null, textSource: 'file', text, passages: [passage(3, 'Two words.', 5)] }, root =>
      assert.deepEqual(underlined(root), ['Two words.']),
    )
  } finally {
    params = { id: 'a' }
  }
})

test('a citation whose id now names other words opens the item at the top', async () => {
  cite(7, 'Words the answer was given')
  scrolled.length = 0
  try {
    const passages = [passage(7, 'Middle words.', essay.indexOf('Middle'))]
    await mount({ textSource: 'article', text: essay, passages }, async root => {
      await layOut(root, 300)
      assert.deepEqual(underlined(root), [])
      assert.deepEqual(scrolled, [])
      assert.doesNotMatch(root.textContent ?? '', /Cited/)
    })
  } finally {
    params = { id: 'a' }
  }
})

test('a cold link with no words trusts the id', async () => {
  cite(7)
  try {
    const passages = [passage(7, 'Middle words.', essay.indexOf('Middle'))]
    await mount({ textSource: 'article', text: essay, passages }, root =>
      assert.deepEqual(underlined(root), ['Middle words.']),
    )
  } finally {
    params = { id: 'a' }
  }
})

test('a citation given its passage cut short still opens it', async () => {
  // Ask clips the last passage that only partly fits, keeping its start.
  cite(7, 'The cited wo')
  try {
    const passages = [passage(7, 'The cited words are here.', essay.indexOf('The cited'))]
    await mount({ textSource: 'article', text: essay, passages }, root =>
      assert.deepEqual(underlined(root), ['The cited words are here.']),
    )
  } finally {
    params = { id: 'a' }
  }
})

test('a passage the screen does not draw is shown marked under Cited', async () => {
  for (const [kind, more] of [
    ['card', { textSource: 'article', text: essay }],
    ['note', {}],
    ['image', { type: 'image' }],
    // A reel's captions are kept, but not drawn with offsets.
    ['body', { textSource: 'captions', text: 'what was said' }],
  ] as const) {
    cite(9, 'Its words')
    try {
      await mount(
        { ...more, passages: [passage(9, 'Its words, all of them.', kind === 'body' ? 0 : null, kind)] },
        root => {
          inOrder(root, ['Cited', 'Its words, all of them.'])
          assert.deepEqual(underlined(root), ['Its words, all of them.'], kind)
        },
      )
    } finally {
      params = { id: 'a' }
    }
  }
})

test("the reader's highlight wins where a cited passage covers it", async () => {
  cite(7, 'The cited words')
  try {
    const at = essay.indexOf('The cited')
    const highlights = [hl('h', 'cited', essay.indexOf('cited'))]
    await mount(
      { textSource: 'article', text: essay, highlights, passages: [passage(7, 'The cited words are here.', at)] },
      root => {
        assert.deepEqual(underlined(root), ['The ', ' words are here.'])
        assert.ok(marked(root, DARK).includes('cited'))
      },
    )
  } finally {
    params = { id: 'a' }
  }
})

test('the passages are asked for only when a citation opens the save', async () => {
  withPassages = []
  await mount({}, () => {})
  assert.deepEqual([...new Set(withPassages)], [false])
  cite(7, 'x')
  withPassages = []
  try {
    await mount({}, () => {})
    // The bar and the page ask alike, so they share one request.
    assert.deepEqual([...new Set(withPassages)], [true])
  } finally {
    params = { id: 'a' }
  }
})

// The column laid out before the citation's scroll was asked for: the scroll
// waited for a next layout, which came with a tag added or a refetch, and
// pulled the reader back to the passage.
test('a citation scrolls once, however often the column lays out after', async () => {
  cite(7, 'The cited words')
  try {
    const passages = [passage(7, 'The cited words are here.', essay.indexOf('The cited'))]
    // Laid out while the save is still the card from the list.
    await mount({ textSource: 'article', text: essay, passages: [] }, async root => {
      await layOut(root, 300)
      scrolled.length = 0
      // Then its passages are here.
      detail = { ...detail, passages }
      await act(async () => rerender())
      assert.equal(scrolled.length, 1, 'scrolled to it')
      await layOut(root, 300)
      await layOut(root, 320)
      assert.equal(scrolled.length, 1, 'and not again')
    })
  } finally {
    params = { id: 'a' }
  }
})

test('a swipe away and back opens the cited save at the top', async () => {
  cite(7, 'The cited words')
  beside = ['a', 'b']
  withPassages = []
  try {
    const passages = [passage(7, 'The cited words are here.', essay.indexOf('The cited'))]
    await mount({ textSource: 'article', text: essay, passages }, async root => {
      await layOut(root, 300)
      scrolled.length = 0
      await act(async () => pager.onTurn(1))
      await act(async () => pager.onTurn(0))
      await layOut(root, 300)
      assert.deepEqual(scrolled, [], 'no second jump')
      assert.deepEqual(underlined(root), [], 'nor a mark')
      assert.equal(withPassages.at(-1), false, 'and no copy with passages asked for')
    })
  } finally {
    params = { id: 'a' }
    beside = ['a']
  }
})

test('what a save names is listed under its gist, and a place opens in Google Maps', async () => {
  const found = [
    { id: 1, kind: 'place', name: 'Al Baik', city: 'Madinah', details: { what: 'fast food' } },
    { id: 2, kind: 'recipe', name: 'Nabidh', city: null, details: { ingredients: ['7 dates'], steps: ['Soak'] } },
  ]
  await mount({ found }, async root => {
    inOrder(root, ['The gist.', '1 place', 'Al Baik', 'fast food · Madinah', '1 recipe', 'Nabidh', 'Your note'])
    assert.doesNotMatch(root.textContent ?? '', /7 dates/)
    const press = (test: (h: Host) => boolean) =>
      act(async () => (hosts(root).find(test) as Host & { props: { onPress: () => void } }).props.onPress())
    await press(h => !!h.props.accessibilityLabel?.toString().endsWith('Open in Google Maps'))
    assert.deepEqual(links, ['https://www.google.com/maps/search/?api=1&query=Al+Baik+fast+food%2C+Madinah'])
    await press(h => h.tagName === 'BUTTON' && !!h.textContent?.startsWith('Nabidh'))
    inOrder(root, ['Nabidh', '7 dates', '1.  Soak'])
    await press(h => h.props.label === 'Remove Al Baik')
    assert.deepEqual(removedFinds, ['Al Baik'])
  })
  // An older server sends no list.
  await mount({}, root => assert.doesNotMatch(root.textContent ?? '', /place|recipe/))
})

test('many links wait to be opened, and one goes where the post said or to a search for it', async () => {
  const link = (id: number, name: string, url?: string) => ({ id, kind: 'link', name, city: null, details: { url } })
  const found = [
    link(1, 'Picks', 'https://github.com/a/picks'),
    ...Array.from({ length: 9 }, (_, i) => link(i + 2, `Tool ${i}`)),
  ]
  links.length = 0
  await mount({ found }, async root => {
    inOrder(root, ['10 links', 'Picks, Tool 0'])
    assert.equal(labelled(root, 'Picks. Open github.com'), undefined, 'a line until it is opened')
    await unfold(root, '10 links')
    await press(root, 'Picks. Open github.com')
    await press(root, 'Tool 0. Search the web')
    assert.deepEqual(links, ['https://github.com/a/picks', 'https://www.google.com/search?q=Tool+0'])
    assert.ok(!hosts(root).some(h => String(h.props.label ?? '').startsWith('Remove')), 'no column of ×')
  })
})

test('a find has no × until the save is here in full, and a bare place reads cleanly', async () => {
  const found = [{ id: 1, kind: 'place', name: 'Al Baik', city: null, details: {} }]
  partly = true
  await mount({ found }, root => {
    assert.match(root.textContent ?? '', /Al Baik/)
    assert.ok(!hosts(root).some(h => h.props.label === 'Remove Al Baik'))
  })
  partly = false
  await mount({ found }, root => {
    assert.ok(hosts(root).some(h => h.props.label === 'Remove Al Baik'))
    assert.ok(hosts(root).some(h => h.props.accessibilityLabel === 'Al Baik. Open in Google Maps'))
  })
})

// ---- transcripts and audio -------------------------------------------------------

const TALK = transcriptOf([
  { at: 0, text: 'Welcome back.' },
  { at: 754, text: 'She said [sleep] is what matters.' },
])
const AUDIO = { src: 'https://cdn.example/a.mp3', seconds: 900, state: 'done', note: null, costUsd: null }
const talk = { text: TALK, textSource: 'transcript', audio: AUDIO }
const video = { type: 'video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }
const starting = () => {
  players = []
  status = { currentTime: 0, duration: 0, playing: false, error: null }
  pushed.length = 0
  links.length = 0
  ran.length = 0
  modes.length = 0
  transcribed.length = 0
}

test('a transcript is read under its times, and a time plays the episode from there', async () => {
  starting()
  await mount(talk, async root => {
    inOrder(root, ['The gist.', 'Transcript', '15 min'])
    assert.ok(!root.textContent?.includes('Welcome back.'), 'not on the card')
    await unfold(root, 'Transcript')
    inOrder(root, ['0:00', 'Welcome back.', '12:34', 'She said [sleep] is what matters.'])
    assert.ok(!root.textContent?.includes('[12:34]'), 'the time once, and not as it is stored')
    assert.deepEqual(players, [], 'nothing is loaded until it is asked for')
    await press(root, 'Play from 12:34')
    assert.equal(players[0].source?.uri, AUDIO.src)
    assert.deepEqual(players[0].did, ['seek 754', 'play', 'lock true Title'])
    await press(root, 'Play from 0:00')
    assert.deepEqual([players.length, players[0].did.slice(3)], [1, ['seek 0', 'play', 'lock true Title']])
  })
  assert.deepEqual(modes[0], { playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' })
})

test('the passage being said stands out', async () => {
  starting()
  await mount(talk, async root => {
    await unfold(root, 'Transcript')
    await press(root, 'Play from 0:00')
    status = { ...status, currentTime: 760, duration: 900, playing: true }
    await act(async () => rerender())
    const on = hosts(root).filter(h => (h.props.accessibilityState as { selected?: boolean } | undefined)?.selected)
    assert.deepEqual(
      on.map(h => h.textContent),
      ['She said [sleep] is what matters.'],
    )
    assert.ok(root.textContent?.includes('12:40 / 15:00'))
    await press(root, 'Pause')
    assert.equal(players[0].did.at(-1), 'pause')
  })
})

test('an episode heard to its end starts over', async () => {
  starting()
  await mount(talk, async root => {
    await press(root, 'Play')
    status = { ...status, currentTime: 899.8, duration: 900, playing: false }
    await act(async () => rerender())
    await press(root, 'Play')
    assert.ok(players[0].did.slice(-3).includes('seek 0'), players[0].did.join(', '))
  })
})

const watched = { ...talk, ...video, audio: { ...AUDIO, src: null } }
const pageOf = (root: Element) =>
  (hosts(root).find(h => h.props.onMessage)?.props.source as { html: string } | undefined)?.html

test('a link says which site it is from over its title, and a note says nothing', async () => {
  await mount({ url: 'https://www.cnbc.com/2026/a' }, root => inOrder(root, ['cnbc.com', 'Title']))
  await mount({ type: 'note', url: null }, root => assert.ok(!root.textContent?.includes('.com')))
})

test('a video plays in its card, and a time moves it there', async () => {
  starting()
  await mount(watched, async root => {
    await unfold(root, 'Transcript')
    assert.equal(pageOf(root), undefined, 'YouTube is asked for nothing until play is pressed')
    await press(root, 'Play from 12:34')
    const page = pageOf(root)
    assert.match(page ?? '', /embed\/dQw4w9WgXcQ\?start=754&/)
    await press(root, 'Play from 0:00')
    assert.deepEqual(ran, ["command('seekTo',0,true);command('playVideo');true"])
    assert.equal(pageOf(root), page, 'moved, not loaded again')
    const web = hosts(root).find(h => h.props.onMessage)
    assert.ok(web)
    await act(async () => (web.props.onMessage as (e: object) => void)({ nativeEvent: { data: '760.2' } }))
    const on = hosts(root).filter(h => (h.props.accessibilityState as { selected?: boolean } | undefined)?.selected)
    assert.deepEqual(
      on.map(h => h.textContent),
      ['She said [sleep] is what matters.'],
    )
    assert.deepEqual(links, [], 'the YouTube app is not opened')
    // Back is to its card, where it goes on.
    await act(async () => void goBack())
    assert.equal(labelled(root, 'Play from 0:00'), undefined)
    assert.equal(pageOf(root), page, 'not loaded again')
  })
})

test('a video with no transcript plays too, and pauses under another screen', async () => {
  starting()
  try {
    await mount({ ...video, audio: undefined }, async root => {
      await press(root, 'Play Title')
      assert.ok(pageOf(root))
      inFront = false
      await act(async () => rerender())
      assert.deepEqual(ran, ["command('pauseVideo');true"])
    })
  } finally {
    inFront = true
  }
})

test('a citation into a transcript goes there, and starts nothing', async () => {
  starting()
  cite(7, '[12:34] She said')
  try {
    const passages = [passage(7, '[12:34] She said [sleep] is what matters.', TALK.indexOf('[12:34]'))]
    await mount({ ...talk, passages }, async root => {
      assert.ok(underlined(root).join('').startsWith('She said '))
      assert.deepEqual(players, [])
      assert.ok(root.textContent?.includes('12:34 / 15:00'), 'the player is at that moment')
      await press(root, 'Play')
      assert.equal(players[0].did[0], 'seek 754')
    })
  } finally {
    params = { id: 'a' }
  }
})

test('an episode that has gone says so, and its transcript still reads', async () => {
  starting()
  await mount(talk, async root => {
    await press(root, 'Play')
    status = { ...status, error: 'Source error' }
    await act(async () => rerender())
    assert.ok(root.textContent?.includes("The episode can't be played any more. Its transcript is still here."))
    await unfold(root, 'Transcript')
    assert.ok(root.textContent?.includes('Welcome back.'))
  })
})

test('opening another save stops the one that is playing', async () => {
  starting()
  await mount(talk, async root => {
    await press(root, 'Play')
    const { silence } = await import('../../apps/mobile/src/ui/Player.tsx')
    silence('a')
    assert.ok(!players[0].did.includes('pause'), 'not by its own')
    silence('b')
    assert.equal(players[0].did.at(-1), 'pause')
  })
})

test('an uploaded recording plays from this server, with the key it needs', async () => {
  starting()
  const src = '/api/v1/files/f1'
  await mount({ ...talk, type: 'audio', url: null, audio: { ...AUDIO, src } }, async root => {
    await press(root, 'Play')
    assert.equal(players[0].source?.uri, `https://my.kothai${src}`)
  })
})

test('how far the transcript is, in words, and the button that asks for it', async () => {
  starting()
  const says = (audio: object, check: (root: Element) => void | Promise<void>) =>
    mount({ audio: { ...AUDIO, ...audio } }, check)
  await says({ state: 'waiting' }, root => assert.ok(root.textContent?.includes('Transcribing…')))
  await says({ state: 'off' }, root =>
    assert.ok(root.textContent?.includes('Connect a speech model in Settings to get a transcript.')),
  )
  await says({ state: 'none', src: null, note: "Spotify doesn't let" }, root =>
    assert.ok(root.textContent?.includes("Spotify doesn't let")),
  )
  await says({ state: 'ask', costUsd: null }, root => assert.ok(labelled(root, 'Transcribe')))
  await says({ state: 'failed', costUsd: 0.27 }, root => {
    assert.ok(root.textContent?.includes("This couldn't be transcribed."))
    assert.ok(labelled(root, 'Try again (about $0.27)'))
  })
  await says({ state: 'ask', costUsd: 0.68 }, async root => {
    await press(root, 'Transcribe (about $0.68)')
    assert.deepEqual(transcribed, ['a'])
  })
})

test('Ask about this opens a chat carrying the save, and its past chats are listed', async () => {
  starting()
  pastChats = [{ id: 'c', title: 'What about sleep?' }]
  await mount(talk, async root => {
    await press(root, 'Ask about this')
    assert.deepEqual(pushed, [{ pathname: '/chat/[id]', params: { id: 'new', item: 'a' } }])
    await unfold(root, 'Chats about this')
    inOrder(root, ['Chats about this', 'What about sleep?'])
  })
  pastChats = []
  await mount({ audio: { ...AUDIO, state: 'none', src: null } }, root => {
    assert.equal(labelled(root, 'Ask about this'), undefined, 'nothing to ask about')
    assert.ok(!root.textContent?.includes('Chats about this'))
  })
})

test('an older server, with no word of audio, draws the page as before', async () => {
  starting()
  await mount({ text: 'The article.', textSource: 'article' }, root => {
    assert.equal(labelled(root, 'Ask about this'), undefined, 'it would answer from everything')
    assert.equal(labelled(root, 'Play'), undefined)
    assert.ok(root.textContent?.includes('The article.'))
  })
})

test('a save shows its tags, each opening what else has it, and the last changing them', async () => {
  await mount({ tags: ['cricut', 'stickers'] }, async root => {
    inOrder(root, ['The gist.', '#cricut', '#stickers', 'Spaces', 'Your note'])
    await press(root, 'Everything tagged cricut')
    assert.deepEqual(pushed.at(-1), { pathname: '/search', params: { q: 'cricut' } })
    await press(root, 'Change tags')
    assert.ok(labelled(root, 'stickers'), 'each to take off')
  })
})

test("a reel plays in Instagram's player once play is pressed, and its links leave the app", async () => {
  starting()
  const reel = { type: 'video', url: 'https://www.instagram.com/reel/DSInF0VjcgG/?igsh=x', thumb: '/t' }
  await mount(reel, async root => {
    const web = () => hosts(root).find(h => h.props.injectedJavaScript)
    assert.equal(web(), undefined, 'Instagram is asked for nothing until then')
    await press(root, 'Play Title')
    const at = 'https://www.instagram.com/reel/DSInF0VjcgG/embed/'
    assert.deepEqual(web()?.props.source, { uri: at })
    const goes = web()?.props.onShouldStartLoadWithRequest as (r: object) => boolean
    assert.equal(goes({ url: at, isTopFrame: true }), true)
    assert.equal(goes({ url: 'https://www.instagram.com/someone/', isTopFrame: true }), false)
    assert.deepEqual(links, ['https://www.instagram.com/someone/'])
  })
})

test('a note that could not be saved is still there to try again', async () => {
  await mount({ note: '' }, async root => {
    const box = () => hosts(root).find(h => h.props.accessibilityLabel === 'Your note')
    const type = (words: string) =>
      act(async () => {
        const typed = box()?.props.onChangeText as ((t: string) => void) | undefined
        typed?.(words)
      })
    await unfold(root, 'Your note')
    assert.equal(labelled(root, 'Save note')?.props.disabled, true, 'nothing to save yet')
    await press(root, 'Speak')
    assert.equal(box()?.props.value, 'For the kitchen', 'said, and waiting to be saved')
    await type('For the kitchen ')
    noteFails = true
    await press(root, 'Save note')
    assert.ok(root.textContent?.includes('Not saved. No network'))
    assert.equal(box()?.props.value, 'For the kitchen ')
    noteFails = false
    await press(root, 'Save note')
    assert.deepEqual(notes, ['For the kitchen'])
    assert.equal(box(), undefined, 'closed once saved')
  })
})

test('a save opened from the share screen has its note open', async () => {
  params = { id: 'a', note: '1' }
  try {
    await mount({ note: '' }, root => assert.ok(labelled(root, 'Save note')))
  } finally {
    params = { id: 'a' }
  }
  await mount({ note: '' }, root => assert.equal(labelled(root, 'Save note'), undefined))
})

test('an old save says what is left to look at, and nothing once it is read whole', async () => {
  await mount({ unread: true, pending: true }, root => inOrder(root, ['Links and places in it', 'Looking…']))
  await mount({ unread: true, glanced: true }, root => inOrder(root, ['More in the video itself', 'Look']))
  await mount({}, root => assert.ok(!root.textContent?.includes('Look')))
})

test('a card says what it is still waiting on, and nothing once it has it', async () => {
  const said = (root: Element) => root.querySelector('em')?.textContent
  fetchingSlides = true
  await mount({ fetched: true }, root => assert.equal(said(root), 'Getting the rest of its pictures'))
  fetchingSlides = false
  await mount({ fetched: true, pending: true, unread: true }, root =>
    assert.equal(said(root), 'Looking for places and links'),
  )
  await mount({ fetched: false, pending: true }, root => assert.equal(said(root), 'Reading it'))
  await mount({ fetched: true }, root => assert.equal(said(root), undefined))
})
