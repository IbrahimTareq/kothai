// Finding one episode in a show's RSS feed (links/podcast.ts and its child,
// lib/feed-child.ts). A feed is a stranger's file, and can be 10 MB of anything.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { episodeInFeed } from '../../../apps/server/links/podcast.ts'

const PAGE = 'https://show.example/episodes/sleep'
interface Item {
  title: string
  link?: string
  audio?: string
  more?: string
}
const item = ({ title, link = '', audio = 'https://cdn.example/a.mp3', more = '' }: Item) =>
  `<item><title>${title}</title><link>${link}</link>${more}<enclosure url="${audio}" length="1" type="audio/mpeg"/></item>`
const feed = (...items: Item[]) =>
  `<?xml version="1.0"?><rss><channel><title>The Show</title><link>${PAGE}</link>${items.map(item).join('\n')}</channel></rss>`
const find = (xml: string, title: string | null, url = PAGE) => episodeInFeed(xml, { title, url })

test('an episode is found by its title, whatever its case, accents, punctuation or spaces', async () => {
  const xml = feed(
    { title: 'Waking up' },
    {
      title: '<![CDATA[ Café & Sleep:  why we   nap! ]]>',
      audio: 'http://cdn.example/nap.mp3?a=1&amp;b=2',
      more: '<itunes:duration>1:02:03</itunes:duration><description><![CDATA[<p>With <b>Dr. Noor</b>.</p><ul><li>Naps &amp; age</li></ul>]]></description>',
    },
  )
  assert.deepEqual(await find(xml, 'cafe sleep, why we NAP'), {
    url: 'https://cdn.example/nap.mp3?a=1&b=2',
    seconds: 3723,
    notes: 'With Dr. Noor.\nNaps & age',
  })
  assert.equal(await find(xml, 'Something else'), null)
  assert.equal(await find(xml, null), null)
  assert.equal(await find(feed({ title: '🎧' }), '🎵'), null, 'a title with no letters matches nothing')
})

// "mobman 2 – Darknet Diaries" is "150: mobman 2" in that show's feed, and
// "Jane Doe - This American Life" is "800: Jane Doe" (both checked 2026-12-25).
test('the site’s name after a page’s title and a number before an episode’s are not part of it', async () => {
  const xml = feed({ title: '149: mobman' }, { title: '150: mobman 2', audio: 'https://cdn.example/150.mp3' })
  assert.equal((await find(xml, 'mobman 2 – Darknet Diaries'))?.url, 'https://cdn.example/150.mp3')
  assert.equal((await find(xml, 'mobman 2 | Darknet Diaries'))?.url, 'https://cdn.example/150.mp3')
})

test('an item that links to the page is that episode, whatever the two are called', async () => {
  const xml = feed(
    { title: 'S2 E4', link: `${PAGE}/?utm_source=rss`, audio: 'https://cdn.example/s2e4.mp3' },
    { title: 'Sleep', audio: 'https://cdn.example/old.mp3' },
  )
  assert.equal((await find(xml, 'Sleep'))?.url, 'https://cdn.example/s2e4.mp3')
})

test('two episodes that fit are no answer, never a guess', async () => {
  const twice = feed({ title: 'Best of 2025' }, { title: 'Best of 2025', audio: 'https://cdn.example/b.mp3' })
  assert.equal(await find(twice, 'Best of 2025'), null)
})

test('an item with no audio of its own is not an episode', async () => {
  assert.equal(await find(feed({ title: 'Sleep', audio: 'javascript:alert(1)' }), 'Sleep'), null)
  const picture = '<rss><item><title>Sleep</title><enclosure url="https://x/a.jpg" type="image/jpeg"/></item></rss>'
  assert.equal(await find(picture, 'Sleep'), null)
})

test('seconds are read in each form feeds write them, and left out when they are nonsense', async () => {
  for (const [said, seconds] of [
    ['95', 95],
    ['62:03', 3723],
    ['01:02:03', 3723],
    ['soon', null],
    ['0', null],
  ] as const) {
    const xml = feed({ title: 'Sleep', more: `<itunes:duration>${said}</itunes:duration>` })
    assert.equal((await find(xml, 'Sleep'))?.seconds, seconds, said)
  }
})

test('a hostile feed costs its episode, not the server', async t => {
  t.mock.method(console, 'error', () => {})
  const big = 8 * 1024 * 1024
  for (const xml of [
    `<rss><item><title>${'<b'.repeat(big / 2)}`,
    '<item>'.repeat(big / 6),
    '<item><title>&'.repeat(big / 14),
  ]) {
    let ticks = 0
    const tick = setInterval(() => ticks++, 50)
    const start = Date.now()
    const got = await episodeInFeed(xml, { title: 'Sleep', url: PAGE }, { limits: { deadlineMs: 2_000 } })
    clearInterval(tick)
    const elapsed = Date.now() - start
    assert.equal(got, null)
    assert.ok(elapsed < 5_000, `${elapsed} ms`)
    assert.ok(ticks >= elapsed / 50 / 3, `this process kept answering: ${ticks} ticks in ${elapsed} ms`)
  }
})

test('a feed that takes too much memory is stopped', async t => {
  const logged = t.mock.method(console, 'error', () => {}).mock
  // Long enough to be looked at: the parent checks ten times a second.
  const long = feed(...Array.from({ length: 80_000 }, (_, i) => ({ title: `Episode ${i}` })))
  assert.equal(await episodeInFeed(long, { title: 'Sleep', url: PAGE }, { limits: { rssMb: 1 } }), null)
  assert.match(logged.calls.map(c => c.arguments.join(' ')).join('\n'), /show\.example.*memory/)
})
