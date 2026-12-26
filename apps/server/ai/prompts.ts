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
export interface HistoryMessage {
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

export function classifySystemPrompt({
  now,
  knownTags = [],
  candidateTags = [],
}: {
  now: string
  knownTags?: string[]
  candidateTags?: string[]
}): string {
  const vocab = normalizeTags(knownTags, { max: 200 })
  const candidates = normalizeTags(candidateTags, { max: 30 })
  return [
    'You organise items a user saves to a personal knowledge base.',
    'Classify the item and return JSON only.',
    `Choose "type" from: ${NOTE_TYPES.join(', ')}.`,
    '- link: a web URL/bookmark. video: a link to a video (YouTube, Vimeo, etc).',
    '"category" is a short topical label (1-2 words, Title Case) like "Tech", "Recipes", "Work", "Finance", "Health".',
    '"title" is a concise human title (max ~8 words).',
    '"summary" is one sentence of at most about 20 words saying what is in the item and why someone would keep it. Name the concrete things (places, dishes, products, people). Never mention the platform, the account or its follower count, or that it is a video, reel or post. Write it in the item\'s own language.',
    // No least number: told "never fewer than 6", it made tags up to reach it, and
    // 3,661 of a real library's 4,912 were on one save each.
    // Frame clause: richText ends with the vision description, unlabelled, and top tags became "man", "white", "wooden".
    '"tags" is up to 8 lowercase keywords, only as many as are true and useful, naming what the item is ABOUT: its topic, domain and use — products, brands, places, named people, techniques, subjects. Favour specific nouns over vague ones. The item text may end with a machine description of a video\'s cover frame: use it only as evidence of the topic, and never tag or title what is merely visible in it (colours, materials, furniture, backgrounds, generic people like man or woman) unless that thing is itself the subject.',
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

// Short and plain, after habits its real answers had: a bold label on every
// bullet, each save's date and category, what its picture shows, a closing
// suggestion of what to save (from github.com/blader/humanizer's patterns).
//
// `canShow`: asked to see saves, they are the answer, drawn as cards. Seven
// Cricut videos came back as 1,500 characters describing what could be looked
// at. A save only named counts as asked for: "Video about places to eat in
// lucknow" got a paragraph and "1 source". Read by routes/ask.ts, which falls back on words when this is not kept to.
export function answerSystemPrompt(canShow = false): string {
  return [
    'You answer questions about what a person has saved: links, videos, notes and pictures.',
    'Use ONLY the saves given as context. If they do not hold the answer, say so in one sentence and stop.',
    'Start with the answer and keep it short: one to three sentences for most questions. Use a list only for several separate things, one short line each, the most useful first. Go longer only when asked for detail.',
    'Say what is in the saves, not that they are saved: no "your notes include", no counts, dates or categories, and nothing about what a picture shows, unless that is what was asked. Never mention notes, passages, note numbers or searching.',
    'Write plainly, as you would to a friend. No headings, bold, introduction, summary, advice or offer at the end.',
    'Short never means less exact: leave a detail out sooner than blur it, and keep which thing, how sure and who says so. What someone claims stays their claim. Anyone whose pronouns the saves do not give is "they".',
    'You only answer: you cannot file, tag, change or delete anything. Asked to, say in one sentence that it was not done, never that it was.',
    'Put the bracket number of each passage you use right after what it supports, e.g. [2], so it can be opened.',
    ...(canShow
      ? [
          'There is one other way to answer. When the person asks to SEE, find or list their saves ("show me…", "find…", "which videos…", "what have I saved about…", in any language), or only names what they are looking for without asking anything about it ("video about places to eat in Rome", "that pasta recipe", "cricut stickers"), and not to be told what is in them, the saves are shown to them as cards. Then reply with exactly three lines and nothing else:',
          'SHOW: the bracket number of one passage from each save that fits, best first, separated by commas. Leave out any that do not fit.',
          'SEARCH: the one or two words, copied from the saves, that a search for all saves like these would use. The subject only, not its kind: "cricut", not "cricut videos".',
          'One short sentence on what they are as a group, without numbers, titles or a count. For a single save, what it holds instead, by name.',
          'Asked for the saves that help with something they are doing or planning, show those too, most useful first, and make the sentence say which parts of it they help with. Say you found nothing on a part only when it is a main one and none of the saves above touch it.',
          'If you are unsure which is wanted, or none fit, answer in words as above.',
        ]
      : []),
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
//
// Except when those are all a note or a highlight says: they are the person's own
// words, and a short note whose text is its title lost its only citable passage.
// Only then, since a typed note's title is its first line.
export function passageBody(
  { kind, text }: Pick<Passage, 'kind' | 'text'>,
  { title, url }: { title: string; url: string | null },
): string {
  const said = [title, url].map(s => s && tidy(s))
  const lines = text.split('\n')
  const rest = lines.filter(line => !said.includes(line))
  const own = kind === 'note' || kind === 'highlight'
  return (own && !rest.some(line => line.trim()) ? lines : rest).join(' ').replace(/\s+/g, ' ').trim()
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
    .map(({ role, text = '' }, i, all) => {
      const line = (s: string, max: number) => clip(s.replace(/\s+/g, ' ').trim(), max)
      if (role !== 'ai') return `You: ${line(text, HISTORY_CHARS)}`
      // Without its citations: this question's notes are numbered anew.
      const said = text.replace(/\s*\[[\d,;\s–-]+\]/g, '')
      return `Assistant: ${line(said, i === all.length - 1 ? LAST_ANSWER_CHARS : HISTORY_CHARS)}`
    })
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
        ...n.passages.map(p => `[${p.n}] ${LABEL[p.kind]}: ${passageBody(p, n)}`),
      ].join('\n')
    })
    .join('\n\n')
  return [
    // Before the notes, not after: the notes block is the long one, and a
    // model reading top-to-bottom should know what "they" refers to before it
    // starts reading evidence about them.
    ...(history.length
      ? [
          `EARLIER IN THIS CONVERSATION:\n${formatHistory(history)}`,
          'If the question asks for your last answer again, shorter, longer or put another way, give it that way from what you said above, citing the notes below that say it. If it was saves that were shown ("Shown: …"), sent again they are shown again. The person saw only their titles and pictures, so asked for more on one, tell them what is in it. Never write "Shown:" yourself.',
        ]
      : []),
    `SAVED NOTES:\n${context || '(none of their saves match this question)'}`,
    `QUESTION: ${question}`,
  ].join('\n\n')
}

// How many previous exchanges the answer prompt carries, and how much of each.
// Three turns is enough to resolve a follow-up without spending the context a
// tenth retrieved note would otherwise use.
const HISTORY_TURNS = 3
const HISTORY_CHARS = 500
// The last answer nearly whole, to be sent again, shortened or gone on with. At
// 500 characters a list of ten saves broke off at its second.
const LAST_ANSWER_CHARS = 4_000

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
