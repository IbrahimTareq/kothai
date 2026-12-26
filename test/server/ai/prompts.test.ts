// Unit tests for apps/server/ai/prompts.ts — the prompt text and JSON schema the
// provider sends. Written when an on-device provider and a remote one shared
// them; they still pin the question every note is asked.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  NOTE_TYPES,
  CLASSIFY_SCHEMA,
  DESCRIBE_IMAGE_PROMPT,
  classifySystemPrompt,
  classifyUserPrompt,
  answerSystemPrompt,
  answerUserPrompt,
  formatHistory,
  retrievalQuery,
} from '../../../apps/server/ai/prompts.ts'

test('CLASSIFY_SCHEMA requires every field the normaliser reads', () => {
  assert.deepEqual(CLASSIFY_SCHEMA.required, ['type', 'category', 'title', 'summary', 'tags'])
  assert.deepEqual(CLASSIFY_SCHEMA.properties.type.enum, NOTE_TYPES)
})

test('classifySystemPrompt lists every note type', () => {
  const sys = classifySystemPrompt({ now: '2026-01-01', knownTags: [], candidateTags: [] })
  for (const t of NOTE_TYPES) assert.ok(sys.includes(t), `missing type ${t}`)
})

test('classifySystemPrompt includes the vocabulary line only when tags are supplied', () => {
  const without = classifySystemPrompt({ now: 'x', knownTags: [], candidateTags: [] })
  assert.ok(!without.includes('Prefer reusing'))
  const with_ = classifySystemPrompt({ now: 'x', knownTags: ['travel'], candidateTags: [] })
  assert.ok(with_.includes('Prefer reusing'))
  assert.ok(with_.includes('travel'))
})

test('classifySystemPrompt includes the candidate-hashtag line only when candidates are supplied', () => {
  const without = classifySystemPrompt({ now: 'x', knownTags: [], candidateTags: [] })
  assert.ok(!without.includes("item's own hashtags"))
  const with_ = classifySystemPrompt({ now: 'x', knownTags: [], candidateTags: ['makkah'] })
  assert.ok(with_.includes("item's own hashtags"))
})

// It told the model every item was a URL, a note and a PDF included.
test('classifyUserPrompt does not call every item a link, and truncates long text', () => {
  const p = classifyUserPrompt({ text: 'Shopping\n- eggs' })
  assert.ok(!p.includes('is (or contains) a URL'))
  assert.ok(p.includes('Shopping\n- eggs'))
  const long = classifyUserPrompt({ text: 'x'.repeat(5000) })
  assert.ok(long.length < 3200, 'text should be capped at 3000 chars')
})

const REEL = {
  createdAt: '2026-01-01T00:00:00Z',
  type: 'video',
  category: 'Food',
  title: 'Brown butter pasta',
  url: 'https://www.instagram.com/reel/ABC/',
  passages: [
    {
      n: 1,
      kind: 'card' as const,
      text: 'Brown butter pasta\nA 10-minute recipe.\nhttps://www.instagram.com/reel/ABC/\npasta butter',
    },
    { n: 2, kind: 'note' as const, text: 'make this\nfor mum' },
    { n: 3, kind: 'image' as const, text: 'Overlay text reads BEST PASTA EVER.' },
    { n: 4, kind: 'body' as const, text: 'Three ingredients and ten minutes.' },
  ],
}

// The model has to be shown what an item was found by, and to know whose words
// they are: a person's own note answers "what did I think of it", and a machine's
// description of a picture does not.
test('answerUserPrompt says what each item is and whose words each passage is', () => {
  const p = answerUserPrompt({
    question: 'what?',
    contextNotes: [REEL, { ...REEL, title: 'B', type: 'link', url: null, passages: [] }],
  })
  assert.match(p, /\(video, Food, saved .*\) Brown butter pasta\nURL: https:\/\/www\.instagram\.com\/reel\/ABC\/\n/)
  assert.match(p, /\n\(link, Food, saved .*\) B(\n|$)/)
  assert.ok(p.includes('About it: A 10-minute recipe. pasta butter'))
  assert.ok(p.includes("The person's own note: make this for mum"))
  assert.ok(p.includes('What its picture shows: Overlay text reads BEST PASTA EVER.'))
  assert.ok(p.includes('From its text: Three ingredients and ten minutes.'))
  assert.ok(p.includes('QUESTION: what?'))
})

// A citation opens the passage it names, so the model is shown passage numbers
// and the item headers carry none: an item number would be a second thing to
// cite, which opens nothing in particular.
test('each passage in the answer prompt has its own number, running across items', () => {
  const p = answerUserPrompt({
    question: 'what?',
    contextNotes: [
      {
        ...REEL,
        passages: [
          { n: 1, kind: 'note', text: 'make this' },
          { n: 2, kind: 'image', text: 'A pan of pasta.' },
        ],
      },
      { ...REEL, title: 'Soup', passages: [{ n: 3, kind: 'body', text: 'Leeks and potatoes.' }] },
    ],
  })
  const lines = p.split('\n')
  assert.deepEqual(
    lines.filter(l => /^\[\d+\]/.test(l)),
    [
      "[1] The person's own note: make this",
      '[2] What its picture shows: A pan of pasta.',
      '[3] From its text: Leeks and potatoes.',
    ],
  )
  assert.ok(
    lines.filter(l => /saved/.test(l)).every(l => !l.includes('[')),
    'item headers are not numbered',
  )
})

test('answerUserPrompt says the title and the address once, however they are written', () => {
  const p = answerUserPrompt({
    question: 'q',
    contextNotes: [
      {
        ...REEL,
        title: 'cafe\u0301',
        passages: [{ n: 1, kind: 'card', text: `caf\u00e9\n${REEL.url}\nA corner cafe.` }],
      },
    ],
  })
  assert.equal(p.match(/instagram/g)?.length, 1)
  assert.ok(p.includes('[1] About it: A corner cafe.'))
})

test('answerUserPrompt handles an empty note set', () => {
  const p = answerUserPrompt({ question: 'q', contextNotes: [] })
  // Not "no saved notes yet": asked for the capital of Peru, it told someone
  // with 1,884 saves that they had none.
  assert.match(p, /none of their saves match/)
})

test('answerSystemPrompt demands bracket citations of passages', () => {
  assert.ok(answerSystemPrompt().includes('[2]'))
  assert.match(answerSystemPrompt(), /passage/)
})

test('only a question that can be answered with saves is told how to show them', () => {
  assert.match(answerSystemPrompt(true), /^SHOW: /m)
  assert.match(answerSystemPrompt(true), /only names what they are looking for/)
  assert.doesNotMatch(answerSystemPrompt(), /SHOW/)
})

test('DESCRIBE_IMAGE_PROMPT is a non-empty instruction', () => {
  assert.ok(DESCRIBE_IMAGE_PROMPT.length > 20)
})

// ---- chat history --------------------------------------------------------
// Ask persists chats but used to hand the answer model only the current
// question, so every follow-up was answered cold. These cover both halves of
// the fix: the history block in the prompt, and the retrieval query a
// subject-less follow-up is actually searched with.

const HISTORY = [
  { role: 'user', text: 'what pasta recipes have I saved?' },
  { role: 'ai', text: 'You saved a brown butter pasta reel from chefsteps [1].' },
]

test('formatHistory labels each turn and keeps only the recent tail', () => {
  const long = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'ai' : 'user', text: `turn ${i}` }))
  const out = formatHistory(long)
  assert.equal(out.split('\n').length, 6, 'three exchanges — six messages')
  assert.match(out, /turn 19$/)
  assert.doesNotMatch(out, /turn 13/)
  assert.match(formatHistory(HISTORY), /^You: what pasta recipes have I saved\?/)
  assert.match(formatHistory(HISTORY), /Assistant: You saved a brown butter pasta reel/)
})

test('formatHistory clips a very long turn rather than letting it crowd out the notes', () => {
  const long = { role: 'ai', text: 'x'.repeat(9000) }
  const [before, , last] = formatHistory([long, { role: 'user', text: 'again' }, long]).split('\n')
  assert.ok(before.length < 600, `an older turn grew to ${before.length} chars`)
  // Kept to repeat or shorten: at 500 characters "send it again" had a fifth of it.
  assert.ok(last.length > 3000 && last.length < 4100, `the last answer was ${last.length} chars`)
})

test('formatHistory leaves out the numbers an earlier answer cited by', () => {
  // This question's notes are numbered anew: [2] was a video on work, then one on war.
  assert.match(formatHistory([{ role: 'ai', text: 'A reel [1], and two more [2][3].' }]), /A reel, and two more\.$/)
})

test('answerUserPrompt includes the conversation only when there is one, and before the notes', () => {
  const withHistory = answerUserPrompt({ question: 'what else did they make?', contextNotes: [REEL], history: HISTORY })
  assert.match(withHistory, /EARLIER IN THIS CONVERSATION:/)
  assert.ok(
    withHistory.indexOf('EARLIER IN THIS CONVERSATION') < withHistory.indexOf('SAVED NOTES'),
    'the model should know what "they" refers to before it starts reading evidence',
  )

  const without = answerUserPrompt({ question: 'q', contextNotes: [REEL] })
  assert.doesNotMatch(without, /EARLIER IN THIS CONVERSATION/)
})

test('retrievalQuery prepends the previous user turn so a subject-less follow-up retrieves something', () => {
  const q = retrievalQuery('what else did they make?', HISTORY)
  assert.match(q, /what pasta recipes have I saved\?/)
  assert.match(q, /what else did they make\?/)
})

test("retrievalQuery never folds in the assistant's own answer", () => {
  // A generated answer can be several hundred words about the wrong thing;
  // embedding it drags retrieval along with it.
  const q = retrievalQuery('what else?', HISTORY)
  assert.doesNotMatch(q, /chefsteps/)
})

test('retrievalQuery returns the question unchanged for the first turn of a chat', () => {
  assert.equal(retrievalQuery('what pasta did I save?'), 'what pasta did I save?')
  assert.equal(retrievalQuery('q', []), 'q')
  assert.equal(retrievalQuery('q', [{ role: 'ai', text: 'only an answer' }]), 'q')
})

test('classifySystemPrompt asks for what an item is about, not what its image shows', () => {
  // The tag line used to invite "people, materials, settings, activities",
  // and the classify input carries the thumbnail vision description unlabelled
  // after the caption — so a men's mental health reel was tagged "man",
  // "wooden", "setting" off its cover frame and titled "Man at Nighttime
  // Picnic Table".
  const sys = classifySystemPrompt({ now: 'x' })
  assert.doesNotMatch(sys, /settings/)
  assert.match(sys, /ABOUT/)
  assert.match(sys, /cover frame: use it only as evidence of the topic/)
})

test('the summary is a gist for a person, not a description of the platform', () => {
  const p = classifySystemPrompt({ now: '2026-12-23T00:00:00Z' })
  assert.match(p, /"summary" is one sentence/)
  assert.match(p, /why someone would keep it/)
  assert.match(p, /20 words/)
  assert.match(p, /never mention the platform/i)
  assert.match(p, /item's own language/)
  assert.doesNotMatch(p, /for later search/)
})

test("the translation rule covers tags only; the summary stays in the item's own language", () => {
  const p = classifySystemPrompt({ now: 'x' })
  assert.doesNotMatch(p, /translate the meaning/)
  assert.match(p, /tag its concepts in English; the summary stays in the item's own language/)
})

// "never fewer than 6" had tags made up to reach it.
test('the model is asked for no least number of tags', () => {
  const sys = classifySystemPrompt({ now: 'x' })
  assert.match(sys, /only as many as are true and useful/)
  assert.doesNotMatch(sys, /never fewer|at least/)
})
