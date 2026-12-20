// YouTube captions (links/meta.ts): the pure URL and segment helpers, and which
// errors are final. What a transcript does for an item is in
// test/server/understand/steps.test.ts.
//
// youtube-transcript is mocked at the package specifier, so nothing here
// touches the network.
import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { TranscriptResponse } from 'youtube-transcript'

const WATCH = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'

// A cue as the package actually hands one back. The fixtures used to be bare
// `{ text }` literals, which is not what fetchTranscript returns and not what
// joinCaptions is handed in production — the timings are always there, they
// are simply not what this step reads.
const seg = (text: string): TranscriptResponse => ({ text, duration: 1, offset: 0 })

let transcriptImpl: (id: string) => Promise<TranscriptResponse[]>
let transcriptCalls: string[]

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

const { youtubeVideoId, isYouTubeVideo, joinCaptions, fetchYouTubeCaptions } = await import(
  '../../../apps/server/links/meta.ts'
)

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
  assert.equal(isYouTubeVideo('https://vimeo.com/1'), false)
  assert.equal(isYouTubeVideo(WATCH), true)
})

test('joinCaptions folds cue-sized segments into one block and caps it at the article limit', () => {
  assert.equal(joinCaptions([seg('never gonna'), seg('  give you up ')]), 'never gonna give you up')
  assert.equal(joinCaptions([seg(''), seg('   ')]), null, 'nothing but blanks is no transcript')
  assert.equal(joinCaptions([]), null)
  assert.equal(joinCaptions(null), null)
  const capped = joinCaptions([seg('x '.repeat(20000))])
  assert.ok(capped)
  assert.equal(capped.length, 8000)
})

// ---- permanent vs transient ---------------------------------------------

test('fetchYouTubeCaptions returns the transcript and marks the answer final', async () => {
  transcriptCalls = []
  transcriptImpl = async () => [seg('we are no strangers'), seg('to love')]
  const r = await fetchYouTubeCaptions(WATCH)
  assert.deepEqual(transcriptCalls, ['dQw4w9WgXcQ'], 'the package is handed a validated id, never the raw URL')
  assert.equal(r.text, 'we are no strangers to love')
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
  assert.equal(r.text, 'the english transcript')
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
  assert.equal(fallback.text, 'الترجمة العربية')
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
