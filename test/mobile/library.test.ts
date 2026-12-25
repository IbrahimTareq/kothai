import assert from 'node:assert/strict'
import { test } from 'node:test'
import { citeTable, type Item, type ItemsPage, type SourcePassage } from '@kothai/api'
import { applyChanges, dropItem, pollDelay, similarBelow } from '../../apps/mobile/src/lib/changes.ts'
import { pictureSource } from '../../apps/mobile/src/lib/picture.ts'
import { fileName, plainText } from '../../apps/mobile/src/lib/plain.ts'
import {
  filterIcon,
  filters,
  hostOf,
  isAwaitingContent,
  isMediaFirst,
  savedFrom,
  SOURCES,
  sourceLabel,
} from '../../apps/mobile/src/lib/source.ts'
import { leaves, reelPlayer, tiktokPage, VIDEO_PAGE, videoPage } from '../../apps/mobile/src/lib/video.ts'
import { citeParams, raised, splitCites, splitSources, twoColumns } from '../../apps/mobile/src/lib/sources.ts'
import { childrenOf, spaceLabel } from '../../apps/mobile/src/lib/spaces.ts'
import { ago, when } from '../../apps/mobile/src/lib/when.ts'

const item = (id: string, day: number, more: Partial<Item> = {}) =>
  ({ id, type: 'link', url: null, thumb: null, createdAt: `2026-12-${day}T00:00:00.000Z`, ...more }) as Item
const list = (...pages: Item[][]) => ({
  pages: pages.map(
    (items, i): ItemsPage => ({
      items,
      next: null,
      ...(i ? {} : { first: { total: 9, facets: { types: {}, sources: {} }, pending: 0, since: 'a' } }),
    }),
  ),
  pageParams: pages.map(() => undefined),
})
// As `list`, with a page still to come.
const partOf = (...pages: Item[][]) => {
  const all = list(...pages)
  all.pages[all.pages.length - 1].next = 'more'
  return all
}
const delta = (more: object) => ({ cursor: 'b', items: [], deleted: [], pending: 0, spacesChanged: false, ...more })
const ids = (d: { pages: ItemsPage[] }) => d.pages.map(p => p.items.map(i => i.id).join())

test('a new save goes on top, a changed one stays where it is, a deleted one goes', () => {
  const { data, ask } = applyChanges(
    list([item('c', 20), item('b', 19)], [item('a', 18)]),
    delta({ items: [item('d', 21), item('a', 18, { title: 'Read' })], deleted: ['b'], pending: 3 }),
    true,
  )
  assert.deepEqual(ids(data), ['d,c', 'a'])
  assert.equal(data.pages[1].items[0].title, 'Read')
  assert.deepEqual([data.pages[0].first?.total, data.pages[0].first?.since, data.pages[0].first?.pending], [9, 'b', 3])
  assert.equal(ask, false)
})

test('an older item that is not loaded yet waits for its page', () => {
  const { data, ask } = applyChanges(partOf([item('c', 20)]), delta({ items: [item('x', 10)] }), true)
  assert.deepEqual(ids(data), ['c'])
  assert.equal(ask, false)
})

// Restored on the web, it was taken for one further down: the open list stayed
// one short, and its count one low, until it was pulled.
for (const [where, before] of [
  ['on a loaded page', partOf([item('c', 20), item('b', 19)], [item('a', 18)])],
  ['above the last card, with the whole list loaded', list([item('c', 20), item('b', 19), item('a', 18)])],
  ['the last card, with the whole list loaded', list([item('c', 20), item('b', 19)])],
] as const)
  test(`a save that comes back is asked for once: ${where}`, () => {
    const back = item('b', 19)
    const without = applyChanges(before, delta({ deleted: ['b'] }), true)
    assert.equal(without.ask, false)
    const returned = applyChanges(without.data, delta({ items: [back], cursor: 'c' }), true)
    assert.equal(returned.ask, true)
    // The next poll asks from after it, and once refetched it is known.
    assert.equal(returned.data.pages[0].first?.since, 'c')
    assert.equal(applyChanges(returned.data, delta({}), true).ask, false)
    assert.equal(applyChanges(before, delta({ items: [back] }), true).ask, false)
  })

test('one dated the same as the last card loaded is asked for, and one deleted again is not', () => {
  const loaded = partOf([item('c', 20), item('a', 18)])
  assert.equal(applyChanges(loaded, delta({ items: [item('x', 18)] }), true).ask, true)
  assert.equal(applyChanges(loaded, delta({ items: [item('x', 19)], deleted: ['x'] }), true).ask, false)
})

// Labelling a backlog in the background changes old saves every few seconds.
test('under a search an older save that changed is not asked about', () => {
  assert.equal(applyChanges(list([item('c', 20), item('a', 18)]), delta({ items: [item('b', 19)] }), false).ask, false)
})

test('under a search a new save is asked about, not guessed', () => {
  const { data, ask } = applyChanges(list([item('c', 20)]), delta({ items: [item('d', 21)] }), false)
  assert.deepEqual(ids(data), ['c'])
  assert.equal(ask, true)
})

test('deleting counts one fewer, and an unknown id changes nothing', () => {
  const before = list([item('c', 20)])
  assert.equal(dropItem(before, 'c').pages[0].first?.total, 8)
  assert.equal(dropItem(before, 'nope'), before)
})

test('a card waiting on screen is polled for fast', () => {
  assert.equal(pollDelay(list([item('a', 1, { pending: true, fetched: false })])), 1500)
  assert.equal(pollDelay(list([item('a', 1, { pending: true, fetched: true })])), 4000)
})

test('the key goes to this server only', () => {
  const at = { server: 'https://k.test', token: 'secret' }
  assert.deepEqual(pictureSource(at, '/api/v1/files/a'), {
    uri: 'https://k.test/api/v1/files/a',
    headers: { Authorization: 'Bearer secret' },
  })
  for (const bad of ['https://evil.test/a.png', '//evil.test/a.png', '@evil.test/a', '.evil.test/a', '', null])
    assert.equal(pictureSource(at, bad), undefined, String(bad))
})

test('sources are named, and only real hosts are brands', () => {
  assert.equal(hostOf('https://me@www.Example.com:80/a'), 'example.com')
  assert.equal(sourceLabel(item('a', 1, { url: 'https://m.youtube.com/watch' })), 'YouTube')
  assert.equal(sourceLabel(item('a', 1, { url: 'https://notx.com/', siteName: null })), 'notx.com')
  assert.equal(sourceLabel(item('a', 1, { type: 'note' })), 'Note')
  assert.equal(isMediaFirst(item('a', 1, { url: 'https://www.tiktok.com/@a/video/1' })), true)
  assert.equal(isMediaFirst(item('a', 1, { url: 'https://blog.test/' })), false)
  assert.equal(isAwaitingContent(item('a', 1, { pending: true, fetched: true })), false)
})

test('chips are what the library holds, and the chosen one never disappears', () => {
  const facets = { types: { video: 2, note: 0 }, sources: { web: 1 } }
  assert.deepEqual(
    filters(facets).map(f => f.label),
    ['Videos', 'Web'],
  )
  assert.equal(filters({ types: {}, sources: {} }, { label: 'PDFs', type: 'pdf' })[0].label, 'PDFs')
})

test('citations split from the rest, and unknown numbers stay text', () => {
  const s = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const { cited, others } = splitSources('Yes [3], and [1][3]. [9]', s)
  assert.deepEqual(
    cited.map(c => [c.n, c.item.id]),
    [
      [3, 'c'],
      [1, 'a'],
    ],
  )
  assert.deepEqual(others, [{ id: 'b' }])
  assert.deepEqual(splitCites('Yes [3]. [9]', citeTable(s)), ['Yes', 3, '. [9]'])
})

const passage = (n: number, id = n * 10, text = `words ${n}`): SourcePassage => ({
  n,
  id,
  kind: 'body',
  text,
  at: 0,
  page: null,
  foundId: null,
})

test('splitSources groups citations by item using passage numbers', () => {
  const s = [
    { id: 'a', passages: [passage(1), passage(3)] },
    { id: 'b', passages: [passage(2)] },
    // Looked at, given nothing: no number names it.
    { id: 'c', passages: [] },
  ]
  const { cited, others } = splitSources('Yes [3], then [2][1]. [4]', s)
  assert.deepEqual(
    cited.map(c => [c.n, c.item.id]),
    [
      [3, 'a'],
      [2, 'b'],
    ],
  )
  assert.deepEqual(
    others.map(o => o.id),
    ['c'],
  )
})

test('splitCites keeps a number that names a passage', () => {
  const table = citeTable([
    { id: 'a', passages: [passage(1), passage(2), passage(3)] },
    { id: 'b', passages: [passage(4)] },
  ])
  // Four passages over two sources: [4] is one, [5] is nothing.
  assert.deepEqual(splitCites('A [4]. [5]', table), ['A', 4, '. [5]'])
  // Nothing is left of the space between two.
  assert.deepEqual(splitCites('A [1] [4]', table), ['A', 1, 4])
  assert.equal(raised(140), '¹⁴⁰')
})

test("an old chat's numbers still name items", () => {
  const s = [{ id: 'a' }, { id: 'b' }]
  const { cited, others } = splitSources('Only [2].', s)
  assert.deepEqual(
    cited.map(c => [c.n, c.item.id]),
    [[2, 'b']],
  )
  assert.deepEqual(others, [{ id: 'a' }])
  assert.deepEqual(splitCites('[2] and [3]', citeTable(s)), [2, ' and [3]'])
  // It has no passage to open: the item opens at the top.
  assert.deepEqual(citeParams({ item: { id: 'b' }, passage: null }), { id: 'b' })
})

test("a citation's number opens its passage, with the words it was given", () => {
  assert.deepEqual(citeParams({ item: { id: 'a' }, passage: passage(3, 77, 'the cited words') }), {
    id: 'a',
    passage: '77',
    words: 'the cited words',
  })
})

test('spaces nest, and one whose parent is gone is at the top', () => {
  const spaces = [
    { id: '1', name: 'Travel' },
    { id: '2', name: 'Japan', parentId: '1' },
    { id: '3', name: 'Lost', parentId: 'gone' },
  ]
  assert.equal(spaceLabel(spaces, '2'), 'Travel / Japan')
  assert.deepEqual(
    childrenOf(spaces).map(s => s.name),
    ['Lost', 'Travel'],
  )
  assert.deepEqual(
    childrenOf(spaces, '1').map(s => s.name),
    ['Japan'],
  )
})

test('times read short', () => {
  const now = Date.parse('2026-12-23T12:00:00Z')
  assert.equal(when('2026-12-23T11:55:00Z', now), '5m')
  assert.equal(when('2026-12-20T12:00:00Z', now), '3d')
  assert.equal(when('2025-03-05T12:00:00Z', now), '5 Mar 2025')
})

test('a note on a card is its words, not its Markdown', () => {
  assert.equal(
    plainText('Garden\n- **Lavender** by the [gate](https://a.test)\n- Fig\n\n> Quote'),
    'Garden\nLavender by the gate\nFig\nQuote',
  )
})

test('a title becomes a file name that is one file, whatever it holds', () => {
  assert.equal(fileName('Receipt 2026'), 'Receipt 2026')
  assert.equal(fileName('../../a/b: 50%'), 'a b  50')
  assert.equal(fileName('..'), 'Document')
  assert.equal(fileName(''), 'Document')
  assert.equal(fileName('é'.repeat(300)).length, 60)
})

test('similar shows below the exact matches once they end', () => {
  const [a, b] = [item('a', 20), item('b', 19)]
  assert.deepEqual(similarBelow([a], false, [b]), [], 'a page of exact matches is still to come')
  assert.deepEqual(similarBelow([a], true, [b]), [b])
  assert.deepEqual(similarBelow([a], true, undefined), [], 'not answered yet')
})

test('similar shows at once when nothing matches exactly', () => {
  const b = item('b', 19)
  assert.deepEqual(similarBelow([], true, [b]), [b])
})

test('an item in both lists shows once, as exact', () => {
  const [a, b] = [item('a', 20), item('b', 19)]
  assert.deepEqual(similarBelow([a], true, [a, b]), [b])
})

// The poll tells similar cards what changed, as it does the exact ones, and
// never adds to them: only the server says what is similar.
test('a similar card changed or deleted elsewhere is told by the poll', () => {
  const { data } = applyChanges(
    list([item('b', 19), item('c', 18)]),
    delta({ items: [item('b', 19, { title: 'Edited' }), item('n', 25)], deleted: ['c'] }),
    false,
  )
  assert.deepEqual(ids(data), ['b'])
  assert.equal(data.pages[0].items[0].title, 'Edited')
})

test("a video's page plays that video from the second asked for, and says who is playing it", () => {
  const page = videoPage('jNQXAC9IVRw', 12.9)
  assert.match(page, /youtube-nocookie\.com\/embed\/jNQXAC9IVRw\?start=12&amp;/)
  // Without these YouTube refuses to play it (its error 153).
  assert.match(page, /origin=https%3A%2F%2Fapp\.kothai\.mobile/)
  assert.match(page, /name="referrer" content="strict-origin-when-cross-origin"/)
})

test("only YouTube's links leave the video's page", () => {
  assert.equal(leaves('https://www.youtube.com/watch?v=jNQXAC9IVRw'), true)
  assert.equal(leaves(`${VIDEO_PAGE}/`), false)
  assert.equal(leaves('about:blank'), false)
})

test('saves shown as an answer fill two columns evenly, the best first', () => {
  const save = (id: string, thumbRatio: number | null) => ({ id, thumb: 'x', thumbRatio })
  const columns = twoColumns([save('tall', 0.5), save('wide', 2), save('next', 1), save('last', 1)])
  assert.deepEqual(
    columns.map(c => c.map(i => i.id)),
    [
      ['tall', 'last'],
      ['wide', 'next'],
    ],
  )
})

test('only a video on Instagram or TikTok has a player, at its own address', () => {
  const at = (path: string) => `https://www.instagram.com/${path}/embed/`
  assert.equal(reelPlayer('https://www.instagram.com/reel/DSInF0VjcgG/?igsh=x', 'link'), at('reel/DSInF0VjcgG'))
  assert.equal(reelPlayer('https://instagram.com/reels/C-ckWmgSS_c', 'video'), at('reel/C-ckWmgSS_c'))
  assert.equal(reelPlayer('https://www.instagram.com/p/DSInF0VjcgG/', 'video'), at('p/DSInF0VjcgG'))
  const tiktok = 'https://www.tiktok.com/player/v1/7280454702410517768'
  assert.equal(reelPlayer('https://www.tiktok.com/video/7280454702410517768', 'video'), tiktok)
  assert.equal(reelPlayer('https://www.tiktok.com/@some.one/video/7280454702410517768?lang=en', 'link'), tiktok)
  for (const [url, type] of [
    ['https://www.instagram.com/p/DSInF0VjcgG/', 'link'],
    ['https://www.instagram.com/someone/', 'video'],
    ['https://www.instagram.com.evil.example/reel/DSInF0VjcgG/', 'video'],
    ['https://www.tiktok.com/@someone', 'video'],
    ['https://www.tiktok.com.evil.example/video/7280454702410517768', 'video'],
    [null, 'note'],
  ] as const)
    assert.equal(reelPlayer(url, type), null, String(url))
})

test('how long ago a save was made, in words', () => {
  const now = Date.parse('2026-12-25T00:00:00Z')
  const said = (iso: string) => ago(iso, now)
  assert.equal(said('2026-11-20T00:00:00Z'), 'a month ago')
  assert.equal(said('2026-01-28T00:00:00Z'), '10 months ago')
  assert.equal(said('2025-06-01T00:00:00Z'), 'a year ago')
  assert.equal(said('2023-11-01T00:00:00Z'), '3 years ago')
})

test('a card says where it was saved from, and a note only when', () => {
  const now = Date.parse('2026-12-25T00:00:00.000Z')
  const from = (url: string | null, siteName: string | null = null) =>
    savedFrom({ type: 'link', createdAt: '2025-10-01T00:00:00.000Z', url, siteName } as unknown as Item, now)
  assert.equal(from('https://www.instagram.com/p/a/'), 'Saved a year ago from Instagram')
  assert.equal(from('https://github.com/a/b'), 'Saved a year ago from GitHub')
  assert.equal(from('https://a.example/x', 'A Blog'), 'Saved a year ago from A Blog')
  assert.equal(from('https://www.a.example/x'), 'Saved a year ago from a.example')
  assert.equal(from(null), 'Saved a year ago')
})

// By itself on a phone TikTok's player is an advert for its app.
test("TikTok's player is framed in a page of the app's own", () => {
  const page = tiktokPage('https://www.tiktok.com/player/v1/7280454702410517768')
  assert.match(page, /<iframe src="https:\/\/www\.tiktok\.com\/player\/v1\/7280454702410517768\?autoplay=1/)
})

test('every filter has an icon, and one from a newer server does without', () => {
  const all = filters({ types: { link: 1, video: 1, image: 1, pdf: 1, note: 1, audio: 1 }, sources: {} })
  const from = SOURCES.map(({ key, label }) => ({ label, source: key }))
  for (const f of [...all, ...from]) assert.ok(filterIcon(f), f.label)
  assert.equal(filterIcon({ label: 'Smell', type: 'smell' }), undefined)
})
