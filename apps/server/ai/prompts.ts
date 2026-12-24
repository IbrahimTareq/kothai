// Prompt text and response schema shared by every inference provider.
//
// Pure: no SDK, no HTTP. Kept apart from the provider since the on-device one
// and the remote one both built their requests from these, so a note was asked
// exactly the same question either way; inlining prompts in a provider would
// guarantee drift the first time one gets tuned.
import type { Passage } from '../core/db/passages.ts'
import { normalizeTags } from '../data/tags.ts'
import { tidy } from '../find/words.ts'

// An item as answerUserPrompt shows it, with the passages it was found by. The
// passages carry the numbers an answer cites (find/ask.ts); the item has none.
interface AnswerNote {
  title: string
  type: string
  category: string
  createdAt: string
  url: string | null
  passages: (Pick<Passage, 'kind' | 'text'> & { n: number })[]
}

// One turn of a persisted chat (see apps/server/core/db/chats.ts). `text` is optional
// because formatHistory has always guarded it.
interface HistoryMessage {
  role: string
  text?: string
}

export const NOTE_TYPES = ['link', 'video']

export const CLASSIFY_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: NOTE_TYPES },
    category: { type: 'string' },
    title: { type: 'string' },
    summary: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['type', 'category', 'title', 'summary', 'tags'],
  additionalProperties: false,
}

export const DESCRIBE_IMAGE_PROMPT =
  'Describe this image in 2-3 sentences for search: visible text, people, objects, UI elements, overall context.'

// The cover frame of a saved video (any platform — a reel, a TikTok, a
// YouTube thumbnail, an og:image). Transcription comes FIRST and is asked for
// explicitly, because short-form covers are built around burned-in hook text
// ("3 ingredients", "DON'T do this in Tokyo") that is usually the single best
// retrieval key the video has, and a model asked only to "describe" will
// paraphrase it away. Chrome is named generically rather than per-platform:
// this used to run only on Instagram thumbnails and now runs on any note that
// has one.
export const DESCRIBE_THUMB_PROMPT = [
  'This is the cover frame of a saved video or link.',
  'First, transcribe any text visible on the image exactly as written — overlay captions, titles, on-screen labels, signs, packaging.',
  'Then describe the frame in 1-2 sentences for search: setting, people, objects, activity.',
  'Ignore player and app chrome: play buttons, usernames, follow buttons, view/like/comment counts, progress bars, watermarks.',
].join(' ')

export function classifySystemPrompt({
  now,
  knownTags = [],
  candidateTags = [],
}: {
  now: string
  knownTags?: string[]
  candidateTags?: string[]
}): string {
  const vocab = normalizeTags(knownTags, { max: 60 })
  const candidates = normalizeTags(candidateTags, { max: 30 })
  return [
    'You organise items a user saves to a personal knowledge base.',
    'Classify the item and return JSON only.',
    `Choose "type" from: ${NOTE_TYPES.join(', ')}.`,
    '- link: a web URL/bookmark. video: a link to a video (YouTube, Vimeo, etc).',
    '"category" is a short topical label (1-2 words, Title Case) like "Tech", "Recipes", "Work", "Finance", "Health".',
    '"title" is a concise human title (max ~8 words).',
    '"summary" is one sentence of at most about 20 words saying what is in the item and why someone would keep it. Name the concrete things (places, dishes, products, people). Never mention the platform, the account or its follower count, or that it is a video, reel or post. Write it in the item\'s own language.',
    // Frame clause: richText ends with the vision description, unlabelled, and top tags became "man", "white", "wooden".
    '"tags" is 6-10 lowercase keywords — never fewer than 6 — naming what the item is ABOUT: its topic, domain and use — products, brands, places, named people, techniques, subjects. Favour specific nouns over vague ones; if you are short of specific nouns, add a second-order concept (occasion, genre, audience) rather than stopping early. The item text may end with a machine description of a video\'s cover frame: use it only as evidence of the topic, and never tag or title what is merely visible in it (colours, materials, furniture, backgrounds, generic people like man or woman) unless that thing is itself the subject.',
    'Never use platform names (instagram, tiktok, youtube, reel), engagement/meta words (fyp, viral, trending, giveaway, packingorders, ad), or filler (info, article, content, misc, general).',
    "If the item is not in English, tag its concepts in English; the summary stays in the item's own language.",
    ...(vocab.length
      ? [`Prefer reusing these existing tags when they fit; invent a new tag only if none apply: ${vocab.join(', ')}.`]
      : []),
    ...(candidates.length
      ? [
          `This item's own hashtags: ${candidates.join(', ')}. Use the ones that are genuinely topical; skip any that are just platform or engagement noise.`,
        ]
      : []),
    `Current date/time is ${now}.`,
  ].join('\n')
}

export function classifyUserPrompt({ text }: { text: string }): string {
  // It said every item was a URL, so a note or a PDF was read as a link to one.
  return `The item is a saved link (its address comes first), a note the person wrote, or text read from an image or document.\n\nITEM:\n${text.slice(0, 3000)}`
}

// ---- embedding input -----------------------------------------------------
// EmbeddingGemma is prompt-instructed: it was trained with task-specific
// prefixes and expects them at inference time. Embedding a query and a
// document through the same raw-text path — which is what happened here
// before — asks the model to place a question and an answer in the same
// region of the space, when the whole point of the training scheme is that
// they are different KINDS of text and should be encoded differently.
//
// The templates are Google's published ones for the retrieval task:
//   query    → "task: search result | query: {q}"
//   document → "title: none | text: {body}"
// ("title: none" is the documented form for a document with no separate
// title; notes have titles, but they are LLM-generated labels rather than the
// document titles the template means, and they are already inside the body.)
//
// This is keyed on the MODEL, not on the provider, because the template is
// model-specific rather than provider-specific. Locally the embed role can be
// EmbeddingGemma or GTE-Large, and GTE is not prompt-instructed — prefixing
// it would just push 25 characters of boilerplate into every vector. Remotely
// the endpoint may be serving anything at all (nomic, bge, an OpenAI
// text-embedding-*), so the same name check applies there: the remote path
// prefixes when, and only when, the configured model name says EmbeddingGemma.
// Getting it wrong in the "no prefix" direction costs some retrieval quality;
// getting it wrong in the "prefix anyway" direction corrupts every vector, so
// the check fails closed.
const PROMPTED_EMBED_MODEL = /embedding[-_ ]?gemma/i

export function isPromptedEmbedModel(model: string | null | undefined): boolean {
  return PROMPTED_EMBED_MODEL.test(model || '')
}

// Embedding models run a fixed batch size — EmbeddingGemma's is 1024 tokens —
// and overflowing it is a hard failure, not a truncation: "batch overflow:
// number of tokens in input line (1032) exceeds batch size (1024)", and the
// note silently ends up with no vector at all. A character budget cannot
// prevent that, because characters are not tokens: 4000 chars of English is
// about 1000 tokens, but 4000 chars of Arabic or emoji is several times that.
// This matters more now than it used to — a note's embed input grew to
// include its article body, and a YouTube transcript is 8000 chars by design.
//
// The estimate is deliberately pessimistic. Undershooting costs a little of
// the tail of one long note; overshooting costs the note its entire vector.
const EMBED_TOKEN_BUDGET = 880 // of 1024, leaving room for the prefix and specials

function tokenCost(code: number): number {
  // Latin text averages ~4 chars/token; 3.6 is that with margin. Anything
  // outside ASCII (CJK, Arabic, and each half of an emoji's surrogate pair)
  // is charged a full token, which is roughly what these tokenizers do.
  return code < 128 ? 1 / 3.6 : 1
}

// Truncate to an estimated token budget, never splitting a surrogate pair.
export function clipToTokens(text: string, maxTokens = EMBED_TOKEN_BUDGET): string {
  const s = text || ''
  let cost = 0
  for (let i = 0; i < s.length; i++) {
    cost += tokenCost(s.charCodeAt(i))
    if (cost > maxTokens) return clip(s, i)
  }
  return s
}

export function embedInput(
  text: string | null | undefined,
  { mode = 'document', model = '', title = '' }: { mode?: 'document' | 'query'; model?: string; title?: string } = {},
): string {
  const body = (text || '').trim()
  const head = title.trim()
  if (!isPromptedEmbedModel(model)) return head ? `${head}\n${body}` : body
  return mode === 'query' ? `task: search result | query: ${body}` : `title: ${head || 'none'} | text: ${body}`
}

export function answerSystemPrompt(): string {
  return [
    'You are the assistant for a personal notes app.',
    "Answer the user's question using ONLY the saved notes provided as context.",
    'Describe the actual content of the relevant note(s) — for an image, say what it depicts; for a link, what it is; for code, the gist. Do NOT just say "see note [2]"; the note is shown to the user as a card, so summarise what they will find there.',
    'Cite each passage you use with its bracket number, e.g. [2], so the passage it came from can be opened.',
    "If the notes don't contain the answer, say so plainly and suggest what to save.",
    'Be concise and direct.',
  ].join('\n')
}

// ---- answer context ------------------------------------------------------
// The model is shown the passages an item was found by (find/ask.ts), and not
// fields picked separately: a saved reel was once found on the strength of its
// caption or its picture, and the model that had to describe it saw only a URL.

// Whose words each passage is, so a person's own note, a page and a machine's
// description of a picture are not given the same weight.
const LABEL: Record<Passage['kind'], string> = {
  card: 'About it',
  note: "The person's own note",
  image: 'What its picture shows',
  body: 'From its text',
  highlight: "The person's own highlight",
  found: 'A thing found in it',
}

// Truncate without ever splitting a surrogate pair.
//
// A plain .slice() cuts by UTF-16 code unit, so a cut landing between the two
// halves of an astral character leaves a LONE SURROGATE — which is not valid
// UTF-8 and is rejected outright by strict consumers. This is not theoretical
// and not rare: social captions are full of emoji, and of the decorative
// Mathematical-Bold-Italic alphabet (U+1D400 block) that reel captions use
// for styled text. A single such caption reaching the prompt mid-character
// took the whole answer down with "formatPrompt: Invalid input format".
export function clip(text: string | null | undefined, max: number): string {
  if (!text || text.length <= max) return text || ''
  const last = text.charCodeAt(max - 1)
  // A high surrogate in the final position means its partner is the character
  // being cut off — drop it too.
  const end = last >= 0xd800 && last <= 0xdbff ? max - 1 : max
  return text.slice(0, end)
}

// A passage as the prompt says it, on one line. Not the title and the address
// again: the item's header has just said them. When that leaves nothing,
// find/ask.ts does not give the passage to the model at all.
export function passageBody(text: string, { title, url }: { title: string; url: string | null }): string {
  const said = [title, url].map(s => s && tidy(s))
  return text
    .split('\n')
    .filter(line => !said.includes(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Pure: the tail of a chat, as the answer prompt sees it. Exported for tests.
//
// Only the last few turns, and each one clipped: a chat can run to dozens of
// exchanges, and the answer model's context is already carrying ten notes.
// The point is not to replay the conversation — it is to resolve the pronoun
// in "what else did they make?", which the immediately preceding turn almost
// always supplies.
export function formatHistory(history: HistoryMessage[], { turns = HISTORY_TURNS }: { turns?: number } = {}): string {
  return history
    .slice(-turns * 2)
    .map(
      m =>
        `${m.role === 'ai' ? 'Assistant' : 'You'}: ${clip((m.text || '').replace(/\s+/g, ' ').trim(), HISTORY_CHARS)}`,
    )
    .join('\n')
}

export function answerUserPrompt({
  question,
  contextNotes,
  history = [],
}: {
  question: string
  contextNotes: AnswerNote[]
  history?: HistoryMessage[]
}): string {
  const context = contextNotes
    .map(n => {
      const date = new Date(n.createdAt).toLocaleDateString()
      return [
        `(${n.type}, ${n.category}, saved ${date}) ${n.title}`,
        // Tells the model whether it is looking at a reel, a repo or an article.
        ...(n.url ? [`URL: ${n.url}`] : []),
        ...n.passages.map(p => `[${p.n}] ${LABEL[p.kind]}: ${passageBody(p.text, n)}`),
      ].join('\n')
    })
    .join('\n\n')
  return [
    // Before the notes, not after: the notes block is the long one, and a
    // model reading top-to-bottom should know what "they" refers to before it
    // starts reading evidence about them.
    ...(history.length ? [`EARLIER IN THIS CONVERSATION:\n${formatHistory(history)}`] : []),
    `SAVED NOTES:\n${context || '(no saved notes yet)'}`,
    `QUESTION: ${question}`,
  ].join('\n\n')
}

// How many previous exchanges the answer prompt carries, and how much of each.
// Three turns is enough to resolve a follow-up without spending the context a
// tenth retrieved note would otherwise use.
const HISTORY_TURNS = 3
const HISTORY_CHARS = 500

// Pure: the text a follow-up question is RETRIEVED with. Prepending the
// previous user turn is the cheap half of the same problem the history block
// solves: "what else did they make?" embeds to nothing useful on its own —
// there is no subject in it — so retrieval would answer a different question
// than the one the model is then asked. Only the previous USER turn is
// prepended, never the assistant's answer: an answer is model-generated prose
// that can be several hundred words about the wrong thing, and folding it into
// the query vector drags retrieval toward whatever it happened to say.
export function retrievalQuery(question: string, history: HistoryMessage[] = []): string {
  const lastUser = [...history].reverse().find(m => m.role === 'user' && (m.text || '').trim())
  // `?.text` rather than a bare `!lastUser`: find() already guarantees a
  // non-empty text on whatever it returns, so this is the same check written
  // where the type can see it, not a second guard.
  if (!lastUser?.text) return question
  return `${clip(lastUser.text.trim(), HISTORY_CHARS)}\n${question}`
}
