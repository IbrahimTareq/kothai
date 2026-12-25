// Reading and playing a transcript: its times are buttons, the player follows
// them, and a citation opens the moment it cites. Mounted for real against a
// stand-in server, as citations.test.ts does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import { parseHTML } from 'linkedom'
import ts from 'typescript'
import type { ItemAudio } from '@kothai/api'
import { paragraphsOf, transcriptOf } from '@kothai/api/transcript'

// Node strips types but not JSX and wants extensions (see gist.test.ts).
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

const { document, window: win } = parseHTML('<div id="root"></div>')
// Where the frame's messages arrive: Node's own global takes no listeners.
const bus = new EventTarget()
Object.assign(globalThis, {
  addEventListener: bus.addEventListener.bind(bus),
  removeEventListener: bus.removeEventListener.bind(bus),
  window: globalThis,
  document,
  location: new URL('https://kothai.example/'),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { act, createElement, createRef } = await import('react')
const { createRoot } = await import('react-dom/client')
const { Transcript } = await import('../../apps/web/components/Transcript.tsx')
const { Player } = await import('../../apps/web/components/Player.tsx')
const { ArticlePanel } = await import('../../apps/web/views/ArticlePanel.tsx')
const { MainPanel } = await import('../../apps/web/views/MainPanel.tsx')
type Handle = import('../../apps/web/components/Player.tsx').PlayerHandle

let detail: Record<string, unknown> = {}
let status = 200
const sent: string[] = []
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  sent.push(`${init?.method ?? 'GET'} ${url}`)
  return new Response(JSON.stringify(status === 200 ? { item: detail } : { error: 'No.', code: 'x' }), { status })
}) as typeof globalThis.fetch
const scrolled: Element[] = []
;(win.Element.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = function (this: Element) {
  scrolled.push(this)
}

async function mount(view: ReturnType<typeof createElement>, check: (root: Element) => void | Promise<void>) {
  scrolled.length = 0
  sent.length = 0
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  await act(async () => root.render(view))
  try {
    await check(host)
  } finally {
    await act(async () => root.unmount())
  }
}
const all = (root: Element, q: string) => [...root.querySelectorAll(q)] as HTMLElement[]
const words = (root: Element, q: string) => all(root, q).map(e => e.textContent)
const press = (el: Element | undefined) => act(async () => (el as HTMLElement).click())
const fire = (el: Element, name: string) =>
  act(async () => void el.dispatchEvent(new win.Event(name, { bubbles: true })))

const TEXT = transcriptOf([
  { at: 0, text: 'Welcome back. [laughs]' },
  { at: 754, text: 'She said *sleep* is what matters.' },
  { at: 3723, text: 'Good night.' },
])
const AUDIO: ItemAudio = { src: 'https://cdn.example/a.mp3', seconds: 4000, state: 'done', note: null, costUsd: null }
const item = {
  id: 'a',
  ts: 0,
  type: 'link' as const,
  tags: [],
  pending: false,
  title: 'Sleep',
  url: 'https://show.example/1',
}
const full = (more: object = {}) => ({
  ...item,
  createdAt: '',
  slides: [],
  highlights: [],
  points: [],
  text: TEXT,
  textSource: 'transcript',
  audio: AUDIO,
  ...more,
})
const video = { ...item, type: 'video' as const, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', thumb: '/t.jpg' }

// ---- the text --------------------------------------------------------------------

test('each paragraph’s time is a button that goes there', async () => {
  const went: number[] = []
  await mount(
    createElement(Transcript, { text: TEXT, marks: [], now: null, onSeek: s => went.push(s) }),
    async root => {
      assert.deepEqual(words(root, 'button'), ['0:00', '12:34', '1:02:03'])
      await press(all(root, 'button')[1])
      assert.deepEqual(went, [754])
      assert.equal(all(root, 'button')[1].getAttribute('aria-label'), 'Play from 12:34')
    },
  )
})

test('a time is not drawn twice, and every other word keeps its place in the stored text', async () => {
  await mount(createElement(Transcript, { text: TEXT, marks: [], now: null, onSeek: () => {} }), root => {
    const placed = all(root, '[data-at]')
    for (const p of placed) {
      const at = Number(p.getAttribute('data-at'))
      assert.equal(TEXT.slice(at, at + (p.textContent ?? '').length), p.textContent)
    }
    assert.equal(
      placed
        .map(p => p.textContent)
        .join('|')
        .includes('['),
      true,
      'the [laughs] that was said',
    )
    assert.doesNotMatch(placed.map(p => p.textContent).join(''), /12:34/)
    assert.deepEqual(
      all(root, 'p').map(p => (p.textContent ?? '').replace(/^[\d:]+/, '')),
      ['Welcome back. [laughs]', 'She said *sleep* is what matters.', 'Good night.'],
    )
  })
})

test('the paragraph being played is marked, and only it', async () => {
  const current = async (now: number | null) => {
    let got: (string | null)[] = []
    await mount(createElement(Transcript, { text: TEXT, marks: [], now, onSeek: () => {} }), root => {
      got = all(root, '[aria-current]').map(p => (p.textContent ?? '').slice(0, 5))
    })
    return got
  }
  assert.deepEqual(await current(760), ['12:34'])
  assert.deepEqual(await current(754), ['12:34'])
  assert.deepEqual(await current(0), ['0:00W'])
  assert.deepEqual(await current(null), [])
})

test('the closing note of a transcript cut short has no time', async () => {
  const cut = transcriptOf([
    { at: 0, text: 'Words.' },
    { at: 14_400, text: '' },
  ])
  await mount(createElement(Transcript, { text: cut, marks: [], now: null, onSeek: () => {} }), root => {
    assert.deepEqual(words(root, 'button'), ['0:00'])
    assert.equal(all(root, 'p')[1].textContent, 'Only the first 4 hours were kept.')
  })
})

// ---- the player ---------------------------------------------------------------------

test('an episode plays from its own address, and nothing of it is loaded before it is asked for', async () => {
  const ref = createRef<Handle>()
  const at: number[] = []
  await mount(createElement(Player, { item: full() as never, onTime: s => at.push(s), ref }), async root => {
    const audio = root.querySelector('audio') as HTMLAudioElement
    assert.equal(audio.getAttribute('src'), AUDIO.src)
    assert.equal(audio.getAttribute('preload'), 'none')
    assert.ok(audio.hasAttribute('controls'))
    let plays = 0
    Object.assign(audio, { currentTime: 0, play: async () => void plays++ })
    ref.current?.seek(754)
    assert.deepEqual([audio.currentTime, plays], [754, 0], 'moved, and still')
    ref.current?.seek(12, true)
    assert.deepEqual([audio.currentTime, plays], [12, 1])
    await fire(audio, 'timeupdate')
    assert.deepEqual(at, [12])
  })
})

test('an episode that has gone says so, and its transcript still reads', async () => {
  detail = full()
  await mount(createElement(ArticlePanel, { item }), async root => {
    await fire(root.querySelector('audio') as Element, 'error')
    assert.deepEqual(words(root, '.exp-article-problem'), [
      'The episode can’t be played any more. Its transcript is still here.',
    ])
    assert.equal(root.querySelector('audio'), null)
    assert.equal(all(root, '.exp-article-body p').length, 3)
  })
})

test('a video is a picture until it is pressed, then YouTube’s player at that moment', async () => {
  const ref = createRef<Handle>()
  await mount(createElement(Player, { item: video as never, onTime: () => {}, ref }), async root => {
    assert.equal(root.querySelector('iframe'), null)
    assert.equal(root.querySelector('script'), null)
    await act(async () => ref.current?.seek(754))
    assert.equal(root.querySelector('iframe'), null, 'a citation starts nothing')
    await press(root.querySelector('button') ?? undefined)
    const src = new URL(String(root.querySelector('iframe')?.getAttribute('src')))
    assert.equal(src.host, 'www.youtube-nocookie.com')
    assert.equal(src.pathname, '/embed/dQw4w9WgXcQ')
    assert.deepEqual(
      ['start', 'autoplay', 'enablejsapi', 'origin'].map(k => src.searchParams.get(k)),
      ['754', '1', '1', 'https://kothai.example'],
    )
  })
})

test('YouTube’s player is told where to go, and only its own word is taken for the time', async () => {
  const ref = createRef<Handle>()
  const at: number[] = []
  await mount(createElement(Player, { item: video as never, onTime: s => at.push(s), ref }), async root => {
    await act(async () => ref.current?.seek(5, true))
    const frame = root.querySelector('iframe') as HTMLIFrameElement
    const told: [unknown, string][] = []
    const inside = { postMessage: (m: string, to: string) => told.push([JSON.parse(m), to]) }
    Object.defineProperty(frame, 'contentWindow', { value: inside, configurable: true })
    await fire(frame, 'load')
    assert.deepEqual(told.shift(), [{ event: 'listening' }, 'https://www.youtube-nocookie.com'])
    ref.current?.seek(754, true)
    assert.deepEqual(
      told.map(([m]) => m),
      [
        { event: 'command', func: 'seekTo', args: [754, true] },
        { event: 'command', func: 'playVideo', args: [] },
      ],
    )
    const say = (origin: string, source: unknown, data: unknown) =>
      act(async () => {
        bus.dispatchEvent(Object.assign(new Event('message'), { origin, source, data: JSON.stringify(data) }))
      })
    const time = { event: 'infoDelivery', info: { currentTime: 760.4 } }
    await say('https://evil.example', inside, time)
    await say('https://www.youtube-nocookie.com', {}, time)
    await say('https://www.youtube-nocookie.com', inside, { event: 'infoDelivery', info: { volume: 1 } })
    assert.deepEqual(at, [])
    await say('https://www.youtube-nocookie.com', inside, time)
    assert.deepEqual(at, [760.4])
  })
})

// ---- the stage -------------------------------------------------------------------------

test('a citation into a transcript scrolls there and moves the player, which stays paused', async () => {
  const { at } = paragraphsOf(TEXT)[1]
  const passage = {
    id: 4,
    kind: 'body',
    text: '[12:34] She said *sleep* is what matters.',
    at,
    page: null,
    foundId: null,
  }
  detail = full({ passages: [passage] })
  await mount(createElement(ArticlePanel, { item, passage: { id: 4, text: null } }), async root => {
    const audio = root.querySelector('audio') as HTMLAudioElement
    assert.equal(audio.currentTime, 754)
    assert.ok(!audio.hasAttribute('autoplay'))
    assert.equal(scrolled.length, 1)
    assert.equal(
      scrolled[0].getAttribute('data-at'),
      String(at + '[12:34] '.length),
      'its own words, not the last of those before',
    )
    assert.match(words(root, 'mark.cite-mark').join(''), /She said \*sleep\* is what matters\./)
  })
})

test('a video’s stage has its player, its points and its transcript', async () => {
  detail = full({ ...video, points: ['One.', 'Two.', 'Three.'], audio: { ...AUDIO, src: null } })
  await mount(createElement(MainPanel, { item: video, passage: null }), root => {
    assert.ok(root.querySelector('button[aria-label="Play"]'))
    assert.deepEqual(words(root, '.ai-lead > ul.ai-list > li'), ['One.', 'Two.', 'Three.'])
    assert.equal(all(root, '.exp-article-body p').length, 3)
  })
})

test('captions kept before times were are read as they are, with no time to press', async () => {
  detail = full({
    ...video,
    text: 'never gonna [0:12] give *you* up',
    textSource: 'captions',
    audio: { ...AUDIO, src: null },
  })
  await mount(createElement(MainPanel, { item: video, passage: null }), root => {
    assert.deepEqual(words(root, '.exp-article-body p'), ['never gonna [0:12] give *you* up'])
    assert.equal(all(root, '.exp-article-body button').length, 0)
  })
})

test('how far the transcript is, in words', async () => {
  const says = async (audio: Partial<ItemAudio>, check: (root: Element) => void | Promise<void>) => {
    detail = full({ text: null, textSource: null, audio: { ...AUDIO, ...audio } })
    await mount(createElement(ArticlePanel, { item }), check)
  }
  await says({ state: 'waiting' }, root => assert.deepEqual(words(root, '[role=status]'), ['Transcribing…']))
  await says({ state: 'off' }, root =>
    assert.deepEqual(words(root, '.exp-article-problem'), ['Connect a speech model in Settings to get a transcript.']),
  )
  await says({ state: 'done', note: 'No speech was found in this episode.' }, root =>
    assert.deepEqual(words(root, '.exp-article-problem'), ['No speech was found in this episode.']),
  )
  await says({ state: 'none', src: null, note: 'Spotify…' }, root => {
    assert.deepEqual(words(root, '.exp-article-problem'), ['Spotify…'])
    assert.equal(root.querySelector('audio'), null)
  })
  await says({ state: 'ask', costUsd: null }, root => assert.ok(words(root, 'button').includes('Transcribe')))
  await says({ state: 'failed', costUsd: 0.27 }, root => {
    assert.deepEqual(words(root, '.exp-article-problem'), ['This couldn’t be transcribed.'])
    assert.ok(words(root, 'button').includes('Try again (about $0.27)'))
  })
  await says({ state: 'ask', costUsd: 0.68 }, async root => {
    const button = all(root, 'button').find(b => b.textContent === 'Transcribe (about $0.68)')
    detail = full({ text: null, textSource: null, audio: { ...AUDIO, state: 'waiting' } })
    await press(button)
    assert.ok(sent.includes('POST /api/v1/items/a/transcribe'))
    assert.deepEqual(words(root, '[role=status]'), ['Transcribing…'])
  })
  await says({ state: 'ask' }, async root => {
    status = 409
    await press(all(root, 'button').find(b => b.textContent === 'Transcribe'))
    status = 200
    assert.deepEqual(words(root, '[role=alert]'), ['No.'])
  })
})

// Its address was made again from the last place gone to, so each pressed time
// reloaded the frame, and a citation into a paused video started it.
test('an open video is moved by messages alone: its frame is never loaded again', async () => {
  const { at } = paragraphsOf(TEXT)[1]
  const passages = [{ id: 4, kind: 'body', text: 'She said *sleep*', at, page: null, foundId: null }]
  detail = full({ ...video, audio: { ...AUDIO, src: null }, passages })
  const view = (passage: { id: number; text: null } | null) => createElement(MainPanel, { item: { ...video }, passage })
  const host = document.getElementById('root') as unknown as Element
  const root = createRoot(host)
  await act(async () => root.render(view(null)))
  await press(all(host, 'button[aria-label="Play"]')[0])
  const src = () => host.querySelector('iframe')?.getAttribute('src')
  const opened = src()
  assert.ok(opened)
  await press(all(host, 'button[aria-label="Play from 1:02:03"]')[0])
  await act(async () => root.render(view(null)))
  assert.equal(src(), opened, 'a pressed time')
  await act(async () => root.render(view({ id: 4, text: null })))
  await act(async () => root.render(view({ id: 4, text: null })))
  assert.equal(src(), opened, 'a citation')
  await act(async () => root.unmount())
})
