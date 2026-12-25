// Reading an Instagram or TikTok post from what yt-dlp says of it. The fixtures
// are `yt-dlp -J --ignore-no-formats-error` (2026.12.12) on public posts by
// @instagram and @metmuseum, trimmed, with the CDN addresses stood in for.
//
// Mocks are installed before post.ts is imported; see oembed.test.ts.
import { type TestContext, test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// post.ts reaches config.ts, which freezes the data dir at import.
process.env.KOTHAI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-post-'))

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../fixtures/yt-dlp/${name}.json`, import.meta.url), 'utf8'))

let answer: unknown
let ytdlp = async () => answer
let asked: string[] = []
let saved: [string, string][] = []
let refused: string[] = []
// What get() answers for each address: the page, and where its redirects landed.
let pages: Record<string, { landed?: string; html?: string }> = {}
let got: string[] = []
// Awaited inside get(), before it answers: what a page load costs.
let loading = async () => {}
// The video download and ffmpeg, standing in: what each wrote, in call order.
let order: string[] = []
let download = async (dir: string) => {
  writeFileSync(path.join(dir, 'video.mp4'), '')
  return path.join(dir, 'video.mp4')
}
let pull = async (dir: string) =>
  [0, 3.3, 6.7].map((at, i) => {
    const file = path.join(dir, `f-0${i + 1}.jpg`)
    writeFileSync(file, '')
    return { file, at }
  })
// What pullFrames was asked for, and what ffprobe answers.
let pulledFor: number[] = []
let probe = async (): Promise<number> => 7.5

const realYtdlp = await import('../../../apps/server/lib/ytdlp.ts')
mock.module('../../../apps/server/lib/ytdlp.ts', {
  namedExports: {
    ...realYtdlp,
    runYtDlp: async (url: string) => {
      asked.push(url)
      return ytdlp()
    },
    downloadVideo: async (_url: string, dir: string) => {
      order.push('download')
      return download(dir)
    },
  },
})
const realFrames = await import('../../../apps/server/lib/frames.ts')
mock.module('../../../apps/server/lib/frames.ts', {
  namedExports: {
    ...realFrames,
    pullFrames: async (_video: string, dir: string, duration: number) => {
      pulledFor.push(duration)
      return pull(dir)
    },
    probeDuration: async () => {
      order.push('probe')
      return probe()
    },
  },
})
const realFetch = await import('../../../apps/server/links/fetch.ts')
mock.module('../../../apps/server/links/fetch.ts', {
  namedExports: {
    ...realFetch,
    get: async (url: string) => {
      got.push(url)
      await loading()
      const page = pages[url]
      if (!page) throw Object.assign(new Error('HTTP 404'), { status: 404 })
      const res = new Response(page.html ?? '', { headers: { 'content-type': 'text/html' } })
      return Object.defineProperty(res, 'url', { value: page.landed ?? url })
    },
    saveThumb: async (src: string, key: string) => {
      if (refused.includes(src)) throw Object.assign(new Error('HTTP 429'), { status: 429 })
      saved.push([src, key])
      return { thumb: `meta-${key}.jpg`, thumbRatio: 0.8 }
    },
  },
})

const { readPost, fetchPost, nextFetchDelay, INSTAGRAM_GAP_MS } = await import('../../../apps/server/links/post.ts')
const { fetchLinkMeta } = await import('../../../apps/server/links/meta.ts')
const { framesDir } = await import('../../../apps/server/understand/frames.ts')

const REEL = 'https://www.instagram.com/reel/DEF456/'
const VIDEO = 'https://www.tiktok.com/@chef/video/7300000000000000000'
const IG = 'https://scontent.cdninstagram.com/v/'

// The throttle remembers across tests, so the clock only goes forward, and
// sleeping moves it. It starts far behind the real one. fetchLinkMeta takes no
// clock, so its tests move Date.now onto this one: on the real one, each
// TikTok there slept out the real 4 s gap after the one before.
let time = 1e9
let slept: number[] = []
const clock = {
  now: () => time,
  sleep: async (ms: number) => {
    slept.push(ms)
    time += ms
  },
}
const onFakeClock = (t: TestContext) => t.mock.method(Date, 'now', () => (time += 60_000))
const read = async (url: string, json: unknown) => {
  answer = json
  saved = []
  const meta = await fetchPost(url, 'a', clock)
  assert.ok(typeof meta !== 'string')
  return meta
}

test('a reel gives its caption, author and cover, no slides', () => {
  const p = readPost(fixture('instagram-reel'))
  assert.match(p.caption ?? '', /\S/)
  assert.equal(p.author, 'instagram')
  assert.equal(p.cover, `${IG}reel.jpg`)
  assert.deepEqual(p.slides, [])
})

test('a carousel gives every slide, in order, the first as its cover', () => {
  const p = readPost(fixture('instagram-carousel'))
  assert.deepEqual(
    p.slides,
    [1, 2, 3, 4].map(n => `${IG}slide-${n}.jpg`),
  )
  assert.equal(p.cover, `${IG}slide-1.jpg`)
  assert.equal(p.author, 'metmuseum')
  assert.match(p.caption ?? '', /^Happy first day of winter/)
})

test('a TikTok video gives its caption, and the handle rather than the display name', () => {
  const p = readPost(fixture('tiktok-video'))
  assert.match(p.caption ?? '', /Met Cloisters/)
  assert.equal(p.author, 'metmuseum', 'not "The Met": the importer stores the handle as `account`')
  assert.ok(p.cover?.startsWith('https://'))
  assert.deepEqual(p.slides, [])
})

test('anything malformed reads as absent', () => {
  for (const junk of [
    null,
    42,
    'x',
    [],
    { description: 7, channel: {}, uploader_id: {}, thumbnail: 'javascript:alert(1)', entries: 'no' },
    { channel: 'some one', entries: [null, 7, { thumbnail: 'file:///etc/passwd' }] },
  ])
    assert.deepEqual(readPost(junk), { caption: null, author: null, cover: null, slides: [] }, JSON.stringify(junk))
})

test('slides stop at 20, repeat nothing and skip addresses that are not web ones', () => {
  const urls = Array.from({ length: 25 }, (_, i) => `${IG}${i}.jpg`)
  const entries = ['file:///etc/passwd', 'data:image/png;base64,AAAA', urls[0], ...urls].map(thumbnail => ({
    thumbnail,
  }))
  assert.deepEqual(readPost({ entries }).slides, urls.slice(0, 20))
})

test('Instagram posts wait 15 s for each other', () => {
  assert.equal(nextFetchDelay(1_000, 0, INSTAGRAM_GAP_MS), 14_000)
  assert.equal(nextFetchDelay(20_000, 0, INSTAGRAM_GAP_MS), 0)
  assert.equal(nextFetchDelay(1_000, 0, INSTAGRAM_GAP_MS, 2_000), 16_000)
})

test('a post saves its cover and every slide through saveThumb, under the item', async () => {
  const meta = await read(REEL, fixture('instagram-carousel'))
  assert.deepEqual(saved, [[`${IG}slide-1.jpg`, 'a'], ...[1, 2, 3, 4].map((n, i) => [`${IG}slide-${n}.jpg`, `a-${i}`])])
  assert.deepEqual(meta.slides, ['meta-a-0.jpg', 'meta-a-1.jpg', 'meta-a-2.jpg', 'meta-a-3.jpg'])
  assert.deepEqual(
    [meta.siteName, meta.siteTitle, meta.author, meta.thumb, meta.thumbRatio],
    ['Instagram', null, 'metmuseum', 'meta-a.jpg', 0.8],
  )
  assert.match(meta.siteText ?? '', /^Happy first day of winter/)
})

test('slides are looked for on Instagram only, and the caption is clipped at 2000', async () => {
  assert.deepEqual((await read(REEL, fixture('instagram-reel'))).slides, [])
  const meta = await read(VIDEO, { extractor_key: 'TikTok', description: 'y'.repeat(3000) })
  assert.equal(meta.siteName, 'TikTok')
  assert.equal(meta.siteText?.length, 2000)
  assert.equal('slides' in meta, false)
})

test("a TikTok's title is its caption's first line, at most 120 characters; an Instagram post has none", async () => {
  const first = 'Same-day sourdough '.repeat(10)
  const description = `${first}\nIngredients:\n80g starter`
  assert.equal((await read(VIDEO, { extractor_key: 'TikTok', description })).siteTitle, first.slice(0, 120))
  assert.equal((await read(VIDEO, { extractor_key: 'TikTok' })).siteTitle, null)
  assert.equal((await read(REEL, { extractor_key: 'Instagram', description })).siteTitle, null)
})

test('a slide that will not download is null in its place, so a short deck can be told from a failed one', async () => {
  refused = [`${IG}slide-2.jpg`]
  const meta = await read(REEL, fixture('instagram-carousel'))
  assert.deepEqual(meta.slides, ['meta-a-0.jpg', null, 'meta-a-2.jpg', 'meta-a-3.jpg'])
  refused = []
})

test('a cover that is only rate limited is left for the image job', async () => {
  refused = [`${IG}reel.jpg`]
  const meta = await read(REEL, fixture('instagram-reel'))
  assert.deepEqual([meta.thumb, meta.thumbSrc], [null, `${IG}reel.jpg`])
  refused = []
})

test('two Instagram fetches are spaced, a TikTok between them is not held to 15 s', async () => {
  time += 60_000
  slept = []
  await read(REEL, {})
  await read(VIDEO, {})
  await read(REEL, {})
  assert.deepEqual(slept.slice(0, 2), [0, 0])
  assert.ok(slept[2] >= 15_000 && slept[2] < 17_000, `${slept[2]}`)
})

// The web lane runs four jobs at once, so TikTok's gap cannot lean on the lane.
test('TikTok posts asked for at once start 4 s apart', async () => {
  time += 60_000
  answer = {}
  const started: number[] = []
  const sleep = async (ms: number) => {
    await new Promise(setImmediate)
    time += ms
    started.push(time)
  }
  await Promise.all([1, 2, 3].map(() => fetchPost(VIDEO, 'a', { now: clock.now, sleep })))
  assert.deepEqual([started[1] - started[0], started[2] - started[1]], [4_000, 4_000])
})

test('TikTok posts are read one at a time, however long one takes', async () => {
  time += 60_000
  answer = {}
  let running = 0
  let most = 0
  ytdlp = async () => {
    most = Math.max(most, ++running)
    await new Promise(r => setTimeout(r, 20))
    running--
    return answer
  }
  await Promise.all([1, 2, 3].map(() => fetchPost(VIDEO, 'a', clock)))
  ytdlp = async () => answer
  assert.equal(most, 1)
})

test('a TikTok post that cannot be read does not hold up the next', async () => {
  time += 60_000
  answer = { extractor_key: 'TikTok', description: 'next' }
  let calls = 0
  ytdlp = async () => {
    if (!calls++) throw new realYtdlp.YtDlpFailed('gone')
    return answer
  }
  const [first, second] = await Promise.allSettled([1, 2].map(() => fetchPost(VIDEO, 'a', clock)))
  ytdlp = async () => answer
  assert.equal(first.status, 'rejected')
  assert.equal(second.status === 'fulfilled' && typeof second.value !== 'string' && second.value.siteText, 'next')
})

test('fetchLinkMeta hands a post to yt-dlp, not to the page', async t => {
  onFakeClock(t)
  answer = fixture('tiktok-video')
  asked = []
  const meta = await fetchLinkMeta(VIDEO, 'a')
  assert.deepEqual(asked, [VIDEO])
  assert.equal(meta.author, 'metmuseum')
})

// What TikTok's share button gives. yt-dlp followed it outside the SSRF guard,
// and one landing on a photo failed "No suitable extractor found", for good.
const SHORT = 'https://vm.tiktok.com/ZMabc123/'

test('a TikTok short link is followed by Kothai, and a video it lands on goes to yt-dlp', async t => {
  onFakeClock(t)
  answer = fixture('tiktok-video')
  asked = []
  got = []
  pages = { [SHORT]: { landed: `${VIDEO}?_r=1` } }
  const meta = await fetchLinkMeta(SHORT, 'a')
  assert.deepEqual([got, asked], [[SHORT], [`${VIDEO}?_r=1`]])
  assert.equal(meta.author, 'metmuseum')
})

test('a TikTok short link that lands on a photo is read off the page', async t => {
  onFakeClock(t)
  const photo = 'https://www.tiktok.com/@chef/photo/7300000000000000001'
  asked = []
  pages = {
    [SHORT]: { landed: photo },
    [photo]: { html: '<html><head><meta property="og:description" content="Same-day sourdough"></head></html>' },
  }
  const meta = await fetchLinkMeta(SHORT, 'a')
  assert.deepEqual(asked, [])
  assert.equal(meta.siteText, 'Same-day sourdough')
})

// Followed in fetchLinkMeta, a short link loaded TikTok outside the turn: a bulk
// import of share-button links sent four page loads at once, the web lane's
// width, with no gap between them.
test('TikTok short links followed at once take their turns, 4 s apart', async () => {
  time += 60_000
  answer = {}
  asked = []
  const other = 'https://vt.tiktok.com/ZSdef456'
  pages = { [SHORT]: { landed: VIDEO }, [other]: { landed: VIDEO } }
  let running = 0
  let most = 0
  const started: number[] = []
  loading = async () => {
    started.push(time)
    most = Math.max(most, ++running)
    await new Promise(r => setTimeout(r, 20))
    running--
  }
  const sleep = async (ms: number) => {
    await new Promise(setImmediate)
    time += ms
  }
  await Promise.all([SHORT, other].map(url => fetchPost(url, 'a', { now: clock.now, sleep })))
  loading = async () => {}
  assert.equal(most, 1)
  assert.equal(started.length, 2)
  assert.ok(started[1] - started[0] >= 4_000, `${started[1] - started[0]}`)
  assert.deepEqual(asked, [VIDEO, VIDEO])
})

// A post's URL is checked before yt-dlp sees it, so one TikTok's redirect sends
// it nowhere else: not even to an Instagram post, read through a lane of its own.
test('a TikTok short link that lands off TikTok never reaches yt-dlp', async t => {
  onFakeClock(t)
  asked = []
  pages = {
    [SHORT]: { landed: REEL },
    [REEL]: { html: '<html><head><meta property="og:description" content="A reel"></head></html>' },
  }
  const meta = await fetchLinkMeta(SHORT, 'a')
  assert.deepEqual(asked, [])
  assert.equal(meta.siteText, 'A reel')
})

// ---- frames ----------------------------------------------------------------------

const reel = { ...(fixture('instagram-reel') as object), duration: 10 }
const framed = async (url: string, json: unknown, itemId: string, video = true) => {
  answer = json
  order = []
  const meta = await fetchPost(url, itemId, { ...clock, video })
  assert.ok(typeof meta !== 'string')
  return meta
}
const left = (itemId: string) => (existsSync(framesDir(itemId)) ? readdirSync(framesDir(itemId)).sort() : [])

test('a video post fetched with video:true leaves its frames and no video', async () => {
  const meta = await framed(REEL, reel, 'v1')
  assert.deepEqual(left('v1'), ['f-00000.jpg', 'f-03300.jpg', 'f-06700.jpg'])
  assert.equal(meta.frames, 3)
  assert.deepEqual(
    readdirSync(path.dirname(framesDir('v1'))).filter(n => n !== 'v1'),
    [],
    'the video and its folder are gone',
  )
})

// yt-dlp 2026.12.12 gives an Instagram reel no duration: when one was required,
// no reel in a real run of 27 saves got frames.
const timeless = { ...(fixture('instagram-reel') as object), duration: null, formats: [{ ext: 'mp4', vcodec: null }] }

test('a reel yt-dlp gives no duration is timed from the downloaded file', async () => {
  pulledFor = []
  const meta = await framed(REEL, timeless, 'd1')
  assert.deepEqual(order, ['download', 'probe'])
  assert.deepEqual(pulledFor, [7.5])
  assert.equal(meta.frames, 3)
  assert.deepEqual(left('d1'), ['f-00000.jpg', 'f-03300.jpg', 'f-06700.jpg'])
})

test('a listed duration is used as it is, without ffprobe', async () => {
  pulledFor = []
  await framed(REEL, reel, 'd2')
  assert.deepEqual([order, pulledFor], [['download'], [10]])
})

test('a post with neither a duration nor formats, a photo, is never downloaded', async () => {
  await framed(REEL, { ...timeless, formats: [] }, 'd3')
  await framed(REEL, { ...timeless, formats: undefined }, 'd3')
  assert.deepEqual([order, left('d3')], [[], []])
})

test('a video ffprobe cannot time keeps its caption and cover; a missing ffprobe fails the fetch', async t => {
  t.mock.method(console, 'warn', () => {})
  probe = async () => {
    throw new realFrames.FramesFailed('failed')
  }
  const meta = await framed(REEL, timeless, 'd4')
  assert.deepEqual([meta.frames, meta.thumb, left('d4')], [0, 'meta-d4.jpg', []])
  probe = async () => {
    throw new realFrames.FramesFailed('missing')
  }
  answer = timeless
  await assert.rejects(fetchPost(REEL, 'd5', { ...clock, video: true }), {
    message: new realFrames.FramesFailed('missing').message,
  })
  probe = async () => 7.5
})

test('without video:true nothing is downloaded', async () => {
  await framed(REEL, reel, 'v2', false)
  assert.deepEqual([order, left('v2')], [[], []])
})

test('a photo carousel is never downloaded, even with video:true', async () => {
  await framed(REEL, { ...(fixture('instagram-carousel') as object), duration: 10 }, 'v3')
  assert.deepEqual([order, left('v3')], [[], []])
})

test('a refused or too-big download leaves the caption, cover and slides, and no frames', async t => {
  t.mock.method(console, 'warn', () => {})
  for (const reason of ['refused', 'too-big'] as const) {
    download = async () => {
      throw new realYtdlp.YtDlpFailed(reason)
    }
    const meta = await framed(REEL, reel, `v4-${reason}`)
    assert.match(meta.siteText ?? '', /\S/)
    assert.equal(meta.thumb, `meta-v4-${reason}.jpg`)
    assert.deepEqual([meta.frames, left(`v4-${reason}`)], [0, []])
  }
  download = async dir => {
    writeFileSync(path.join(dir, 'video.mp4'), '')
    return path.join(dir, 'video.mp4')
  }
})

test('a missing ffmpeg fails the fetch, naming it', async () => {
  const usual = pull
  pull = async () => {
    throw new realFrames.FramesFailed('missing')
  }
  answer = reel
  await assert.rejects(fetchPost(REEL, 'v5', { ...clock, video: true }), {
    message: new realFrames.FramesFailed('missing').message,
  })
  pull = usual
  assert.deepEqual(
    readdirSync(path.dirname(framesDir('v5'))).filter(n => n.startsWith('tmp-')),
    [],
    'the download folder is gone',
  )
})

test("the download runs inside TikTok's turn", async () => {
  time += 60_000
  answer = { extractor_key: 'TikTok', description: 'x', duration: 10 }
  order = []
  ytdlp = async () => {
    order.push('metadata')
    return answer
  }
  const usual = download
  download = async dir => {
    await new Promise(r => setTimeout(r, 20))
    order.push('downloaded')
    return usual(dir)
  }
  await Promise.all(['t1', 't2'].map(id => fetchPost(VIDEO, id, { ...clock, video: true })))
  download = usual
  ytdlp = async () => answer
  assert.deepEqual(order, ['metadata', 'download', 'downloaded', 'metadata', 'download', 'downloaded'])
})

// The download is a second request to the site. With the gap counted from the
// metadata request, a slow download let the next post follow it at once.
test('the gap is counted from the end of the download, whether or not it worked', async t => {
  t.mock.method(console, 'warn', () => {})
  const usual = download
  for (const [i, ok] of [true, false].entries()) {
    time += 60_000
    download = async dir => {
      time += 20_000
      if (!ok) throw new realYtdlp.YtDlpFailed('gone')
      return usual(dir)
    }
    await framed(REEL, reel, `g${i}`)
    slept = []
    await framed(REEL, reel, `g${i}-next`, false)
    assert.ok(slept[0] >= INSTAGRAM_GAP_MS, `${ok}: ${slept[0]}`)
  }
  download = usual
})
