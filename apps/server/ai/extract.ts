// The extract call: one structured question for what a save names (places,
// recipes, films, books, products) and what its pictures show. Its prompt's
// forbidden examples are the wrong finds of the 27-save test
// (docs/superpowers/research_notes/2026-12-23-phase-3-video-extraction-test.md).
import { sameFind } from '../core/db/found.ts'
import type { FoundDetails, FoundKind, SeenIn } from '../core/db/found.ts'

export interface ExtractArgs {
  text: string
  // label: 'Cover', 'Slide 3' or 'Frame 4 at 0:08'. A frame also carries its
  // 1-based number, the one an answer's `frame` points at.
  pictures: { absPath: string; label: string; frame?: number }[]
}

export interface Extracted {
  kind: FoundKind
  name: string
  city: string | null
  details: FoundDetails
  seenIn: SeenIn
  frame: number | null
}

export interface Extraction {
  items: Extracted[]
  imageText: string | null
}

// imageText asks for the visible text first, word for word: short-form covers
// are built around burned-in hook text ("3 ingredients", "DON'T do this in
// Tokyo"), usually the best words there are to find the video by, and a model
// asked only to describe paraphrased it away (the old describe step's prompt).
export const EXTRACT_PROMPT = [
  'You read a post a person saved: its text (caption, article, captions or note) and any pictures (a cover, slides, or numbered frames from a video). Each picture follows its text label: "Cover", "Slide 3" or "Frame 4 at 0:08".',
  'List the things it names or shows, of five kinds:',
  '- place: a specific venue or spot a person could go to (a café, restaurant, shop, mosque, market, park, museum, hotel).',
  '- recipe: a dish the post shows how to make.',
  '- film: a film or series.',
  '- book: a book.',
  '- product: a specific thing a person could buy.',
  'List them in the order the post gives them.',
  '"name" is the thing\'s own name as written, not a description of it.',
  '"city" is the common English name of the city a place is in (e.g. "Madinah"); null for every other kind, and null when the post does not make it clear.',
  '"area" is the neighbourhood, "country" the country, "address" the street address, and "what" the sort of place or product (e.g. "café", "night market", "bookmark"). "ingredients" and "steps" are for recipes, "year" and "director" for films, "author" for books, "brand" for products. Null for any of these the post does not give, apart from ingredients and steps, which are an empty list.',
  '"seen_in" is where you read it: "caption" for the text, "pictures" for a cover or slide, "video" for a frame. "frame" is the N in the label "Frame N at m:ss" of the frame you read it from, or null when it was not read from a frame.',
  '"imageText" is the text visible in the pictures, transcribed exactly as written (overlay captions, titles, on-screen labels, signs, packaging), then one or two sentences of what they show: setting, people, objects, activity. Ignore player and app chrome: play buttons, usernames, follow buttons, view/like/comment counts, progress bars, watermarks. Null when there are no pictures.',
  'Precision matters more than recall. A wrong item is worse than a missing one: when unsure, leave it out.',
  '- A landmark used as a design or motif is not a place: a pencil sharpener shaped like Mount Fuji is a product, and Mount Fuji is not listed.',
  '- A city named only as a destination is not a place: a post about a market "in Makkah" lists the market, never Makkah.',
  '- A city or country on its own is never a place.',
  '- Never guess a brand onto an unbranded object: a plain lapel microphone is not a RØDE microphone. Give a brand only when it is written or said.',
  '- A dish served at a restaurant or bakery is the restaurant or bakery, as a place, not a recipe.',
  // The check set's wrong finds (2026-12-25): a tea bottle used as a prop, a
  // syrup jar on the counter, a novel on a shelf, henna on a market stall,
  // slogans printed on bookmarks, hadith collections quoted as sources.
  '- List only what the post itself names or recommends. Something merely visible is not listed: a drink bottle used as a prop, a jar on the counter, a book on a shelf, goods on a market stall.',
  '- Words printed on an item, such as a slogan or quote on a bookmark or mug, are not its name.',
  '- A source quoted as evidence, such as a hadith collection, a scripture reference or a study, is not a book the post recommends.',
  // Its misses: camera gear named only in hashtags, and an on-screen list
  // entry "4) Kunafa & Arabic coffee" read as a dish.
  '- Hashtags count as naming: "#sonya7iii" names the Sony A7 III camera.',
  '- In an on-screen numbered list of places, every numbered entry is a place, even when its label reads like a food: "4) Kunafa & Arabic coffee" is a place.',
  '- Give ingredients and steps only when the post shows them. Never make up ingredients or steps; give an empty list when the post shows none.',
  'If the post names nothing of these kinds, return an empty list.',
  'Return JSON only, no other text, in this shape: {"items":[{"kind":"place","name":"…","city":null,"area":null,"country":null,"address":null,"what":null,"year":null,"director":null,"author":null,"brand":null,"ingredients":[],"steps":[],"seen_in":"caption","frame":null}],"imageText":null}. "kind" is one of place, recipe, film, book, product.',
].join('\n')

const KINDS: FoundKind[] = ['place', 'recipe', 'film', 'book', 'product']
const SEEN: SeenIn[] = ['caption', 'pictures', 'video']
const TEXT_FIELDS = ['city', 'area', 'country', 'address', 'what', 'year', 'director', 'author', 'brand'] as const
const LIST_FIELDS = ['ingredients', 'steps'] as const

// Which details each kind keeps. A model fills fields a kind has no use for
// (an author on a café), and those must not reach the row.
const DETAILS: Record<FoundKind, (keyof FoundDetails)[]> = {
  place: ['area', 'country', 'address', 'what'],
  recipe: ['ingredients', 'steps'],
  film: ['year', 'director'],
  book: ['author'],
  product: ['brand', 'what'],
}

const nullable = (type: string) => ({ type: [type, 'null'] })
const strings = { type: ['array', 'null'], items: { type: 'string' } }

// Flat rather than one shape per kind: strict mode on several providers
// refuses `oneOf`, so normaliseExtraction folds the fields into details.
const ITEM_PROPERTIES = {
  kind: { type: 'string', enum: KINDS },
  name: { type: 'string' },
  ...Object.fromEntries(TEXT_FIELDS.map(f => [f, nullable('string')])),
  ...Object.fromEntries(LIST_FIELDS.map(f => [f, strings])),
  seen_in: { type: 'string', enum: SEEN },
  frame: nullable('integer'),
}

export const EXTRACT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items', 'imageText'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: Object.keys(ITEM_PROPERTIES),
        properties: ITEM_PROPERTIES,
      },
    },
    imageText: nullable('string'),
  },
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : [])

function item(raw: unknown, frames: number[]): Extracted | null {
  if (!isRecord(raw)) return null
  const kind = KINDS.find(k => k === raw.kind)
  const name = str(raw.name)
  if (!kind || !name) return null
  const details: FoundDetails = {}
  for (const field of DETAILS[kind]) {
    if (field === 'ingredients' || field === 'steps') details[field] = list(raw[field])
    else if (str(raw[field])) details[field] = str(raw[field])
  }
  const city = kind === 'place' ? str(raw.city) || null : null
  // A backstop; the prompt carries the rule. "Makkah" with city "Makkah", or
  // "china" with country "China": in the test a model listed a destination city
  // as a place anyway. Only places carry either field.
  if ([city, details.country].some(other => other && sameFind({ kind, name }, { kind, name: other }))) return null
  const seenIn = SEEN.find(s => s === raw.seen_in) ?? 'caption'
  // Only a video find points at a frame, and only at one that was sent: a frame
  // on a caption find would give it a frame file it was never read from.
  const frame = seenIn === 'video' ? (frames.find(n => n === raw.frame) ?? null) : null
  return { kind, name, city, details, seenIn, frame }
}

// The model's answer, held to what the found table can store. `frames` are the
// numbers of the frames sent: any other frame number points at nothing.
export function normaliseExtraction(raw: unknown, frames: number[]): Extraction {
  if (!isRecord(raw)) return { items: [], imageText: null }
  const items: Extracted[] = []
  for (const entry of Array.isArray(raw.items) ? raw.items : []) {
    const found = item(entry, frames)
    if (found && !items.some(i => sameFind(i, found))) items.push(found)
  }
  return { items, imageText: str(raw.imageText) || null }
}
