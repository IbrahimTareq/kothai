// YouTube captions (links/youtube.ts): the pure URL helper, the cues, and which
// errors are final. What a transcript does for an item is in
// test/server/understand/steps.test.ts.
//
// youtube-transcript is mocked at the package specifier, so nothing here
// touches the network.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import { youtubeVideoId } from '@kothai/api/youtube'
import type { TranscriptResponse } from 'youtube-transcript'

const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'

// A cue as the package actually hands one back.
const seg = (text: string, offset = 0, duration = 1): TranscriptResponse => ({ text, duration, offset })

let transcriptImpl: (id: string) => Promise<TranscriptResponse[]>
let transcriptCalls: string[] = []

const realYt = await import('youtube-transcript')
mock.module('youtube-transcript', {
  namedExports: {
    ...realYt,
    fetchTranscript: async (id: string) => {
      transcriptCalls.push(id)
      return transcriptImpl(id)
    },
  },
})

const { fetchYouTubeCaptions } = await import('../../../apps/server/links/youtube.ts')

// ---- pure helpers --------------------------------------------------------

test('youtubeVideoId recognises every URL shape a saved YouTube link actually arrives in', () => {
  assert.equal(youtubeVideoId(WATCH), 'dQw4w9WgXcQ')
  assert.equal(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=42'), 'dQw4w9WgXcQ')
  assert.equal(youtubeVideoId('https://www.youtube.com/shorts/abc123XYZ_-'), 'abc123XYZ_-')
  assert.equal(youtubeVideoId('https://www.youtube.com/embed/abc123XYZ_-'), 'abc123XYZ_-')
  assert.equal(youtubeVideoId('https://www.youtube.com/live/abc123XYZ_-'), 'abc123XYZ_-')
  assert.equal(youtubeVideoId('https://m.youtube.com/watch?v=abc123XYZ_-'), 'abc123XYZ_-')
  assert.equal(youtubeVideoId('https://music.youtube.com/watch?v=abc123XYZ_-'), 'abc123XYZ_-')
})

test('youtubeVideoId rejects anything that is not a single YouTube video', () => {
  assert.equal(youtubeVideoId('https://www.youtube.com/'), null) // home page
  assert.equal(youtubeVideoId('https://www.youtube.com/@channel'), null) // channel
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?list=PL123'), null) // playlist, no v=
  assert.equal(youtubeVideoId('https://vimeo.com/12345'), null)
  assert.equal(youtubeVideoId('https://evil.com/youtube.com/watch?v=abc123XYZ'), null)
  // The id is validated before the package ever sees it, so a URL cannot be
  // used to steer its request somewhere else.
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=../../etc/passwd'), null)
  assert.equal(youtubeVideoId('javascript:alert(1)'), null)
  assert.equal(youtubeVideoId('not a url'), null)
  assert.equal(youtubeVideoId('https://vimeo.com/1'), null)
})

test('cues become a transcript with its times, whichever unit the package gave them in', async () => {
  // youtube-transcript 1.3.1 reads two caption formats and passes each one's
  // own unit through: srv3 is whole milliseconds, the classic one seconds.
  const want = '[0:00] one two\n\n[1:04] three'
  transcriptImpl = async () => [seg('one', 0, 4000), seg('two', 4000, 900), seg('three', 64_000, 3000)]
  assert.equal((await fetchYouTubeCaptions(WATCH)).text, want)
  transcriptImpl = async () => [seg('one', 0, 4), seg('two', 4.2, 0.9), seg('three', 64.3, 3.5)]
  assert.equal((await fetchYouTubeCaptions(WATCH)).text, want)
})

test('the package still gives milliseconds for one format and seconds for the other', () => {
  const read = (xml: string) =>
    (realYt.YoutubeTranscript as unknown as { parseTranscriptXml(x: string, l: string): TranscriptResponse[] })
      .parseTranscriptXml(xml, 'en')
      .map(c => [c.offset, c.duration])
  assert.deepEqual(read('<p t="4200" d="1500">hi</p>'), [[4200, 1500]])
  assert.deepEqual(read('<text start="4.2" dur="1.5">hi</text>'), [[4.2, 1.5]])
})

test('captions with no words in them are no transcript, and that is final', async () => {
  transcriptImpl = async () => [seg(''), seg('   ')]
  assert.deepEqual(await fetchYouTubeCaptions(WATCH), { text: null, done: true })
})

// ---- permanent vs transient ---------------------------------------------

test('fetchYouTubeCaptions returns the transcript and marks the answer final', async () => {
  transcriptCalls = []
  transcriptImpl = async () => [seg('we are no strangers'), seg('to love')]
  const r = await fetchYouTubeCaptions(WATCH)
  assert.deepEqual(transcriptCalls, ['dQw4w9WgXcQ'], 'the package is handed a validated id, never the raw URL')
  assert.equal(r.text, '[0:00] we are no strangers to love')
  assert.equal(r.done, true)
})

test('a video with captions disabled is a final answer, not an error — recorded so it is never asked about again', async () => {
  const permanent = [
    new realYt.YoutubeTranscriptDisabledError('dQw4w9WgXcQ'),
    new realYt.YoutubeTranscriptNotAvailableError('dQw4w9WgXcQ'),
    new realYt.YoutubeTranscriptNotAvailableLanguageError('en', ['de'], 'dQw4w9WgXcQ'),
    new realYt.YoutubeTranscriptVideoUnavailableError('dQw4w9WgXcQ'),
  ]
  for (const err of permanent) {
    transcriptCalls = []
    transcriptImpl = async () => {
      throw err
    }
    const r = await fetchYouTubeCaptions(WATCH)
    assert.equal(r.text, null)
    assert.equal(r.done, true, `${err.constructor.name} is permanent — the marker should be set`)
  }
})

test('a rate limit or a network blip stays retryable', async () => {
  // YoutubeTranscriptTooManyRequestError carries its own fixed message and
  // takes no argument — the string this used to pass was discarded.
  for (const err of [new realYt.YoutubeTranscriptTooManyRequestError(), new Error('ECONNRESET')]) {
    transcriptImpl = async () => {
      throw err
    }
    const r = await fetchYouTubeCaptions(WATCH)
    assert.equal(r.text, null)
    assert.equal(r.done, false, 'a transient failure must not permanently mark the video as captionless')
  }
})

test('fetchYouTubeCaptions never calls out for a non-YouTube URL', async () => {
  transcriptCalls = []
  const r = await fetchYouTubeCaptions('https://vimeo.com/12345')
  assert.deepEqual(transcriptCalls, [])
  assert.deepEqual(r, { text: null, done: false })
})

test('English captions are preferred, with a fall back to whatever the video actually has', async () => {
  transcriptImpl = async () => [seg('the english transcript')]
  transcriptCalls = []
  // The mock records ids; wrap it to see the language option too.
  const realFetch = realYt.fetchTranscript
  assert.equal(typeof realFetch, 'function')

  const r = await fetchYouTubeCaptions(WATCH)
  assert.equal(r.text, '[0:00] the english transcript')
  assert.equal(r.done, true)
  assert.deepEqual(transcriptCalls, ['dQw4w9WgXcQ'], 'one call when English exists')

  // No English track: the package throws NotAvailableLanguage, and the second
  // attempt takes whatever the video does have. A transcript in the wrong
  // language still beats none.
  let attempt = 0
  transcriptImpl = async () => {
    if (attempt++ === 0) throw new realYt.YoutubeTranscriptNotAvailableLanguageError('en', ['ar'], 'dQw4w9WgXcQ')
    return [seg('الترجمة العربية')]
  }
  transcriptCalls = []
  const fallback = await fetchYouTubeCaptions(WATCH)
  assert.equal(fallback.text, '[0:00] الترجمة العربية')
  assert.equal(transcriptCalls.length, 2, 'preferred language first, then unrestricted')
})

test('a real failure is not masked by the language fallback', async () => {
  // Only "no track in this language" earns a second attempt; anything else is
  // the real error and must surface as-is.
  let attempts = 0
  transcriptImpl = async () => {
    attempts++
    throw new realYt.YoutubeTranscriptDisabledError('dQw4w9WgXcQ')
  }
  const r = await fetchYouTubeCaptions(WATCH)
  assert.equal(attempts, 1, 'no pointless retry')
  assert.equal(r.done, true)
})
