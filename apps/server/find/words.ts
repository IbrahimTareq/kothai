// What counts as a word, for what is indexed and for what is looked up. The
// two have to agree, so both are decided here.

// Scripts written without spaces between words. The word index would keep a
// whole sentence of them as one word, so they are looked for as plain text
// instead. By script extension, so marks shared by kana are included.
const UNSPACED = '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}'
const BORDER = new RegExp(`(?<=[${UNSPACED}])(?=[^${UNSPACED}\\s])|(?<=[^${UNSPACED}\\s])(?=[${UNSPACED}])`, 'gu')

// Text as it is kept, and as a search is put before it is compared with it.
//
// In one form of Unicode: Bengali's য় is one character from some keyboards and
// two from others, and neither found the other. And without the marks that only
// ask for a colour emoji: they count as part of a word, so "☀️Good morning" hid
// "good", and a search for ❤️ was a search for the mark.
export const tidy = (text: string): string => text.normalize('NFC').replace(/[\uFE00-\uFE0F]/g, '')

// What goes into the word index, and what is looked up in it. Accents go here
// because the index takes them off Latin letters only: "ё" typed as "е", the
// usual way in Russian, found nothing. Then words are set apart: "使用React开发" is
// one word to the index, and a search for "React" found nothing.
export const toIndex = (text: string): string =>
  tidy(text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).replace(BORDER, ' ')

// `word`: the whole of a word. `start`: how one begins. `anywhere`: plain text,
// for a script whose words cannot be told apart by looking.
export interface Term {
  text: string
  how: 'word' | 'start' | 'anywhere'
}

// The same characters the index keeps (core/db/migrations/001_init.sql). Marks
// count: without vowel signs a search for "কলো" found "কলা".
const WORD = /[\p{L}\p{N}\p{Co}\p{Mn}\p{Mc}]+/gu
const unspaced = (word: string): boolean => new RegExp(`^[${UNSPACED}]`, 'u').test(word)
const wordsOf = (text: string): string[] => toIndex(text).match(WORD) ?? []

// What a search of the board looks for: every word, the last as far as it has
// been typed. An emoji or a symbol on its own has no words, and is text to find.
// apps/web/domain/searchWords.ts says the same for the client; a parity test
// holds the two together.
export function boardTerms(text: string): Term[] {
  const words = wordsOf(text)
  if (!words.length) {
    const symbol = tidy(text).trim()
    return symbol ? [{ text: symbol, how: 'anywhere' }] : []
  }
  const terms = new Map<string, Term>()
  for (const [i, w] of words.entries()) {
    const how = unspaced(w) ? 'anywhere' : i === words.length - 1 ? 'start' : 'word'
    terms.set(`${how} ${w.toLowerCase()}`, { text: w, how })
  }
  const all = [...terms.values()]
  return all.length > MAX_BOARD_TERMS
    ? all.sort((a, b) => b.text.length - a.text.length).slice(0, MAX_BOARD_TERMS)
    : all
}

// Each term is a question to the database, and nothing else is answered
// meanwhile: a pasted article held the server up for eleven seconds. The longest
// words of a page are enough to find it by.
const MAX_BOARD_TERMS = 12

// English function words, left out of a question before it is looked up.
//
// Finding by any of a question's words treats them all as equally telling, so
// "what did I save about the 1974 Ethiopian revolution?" matched 70% of the
// library on the word "the", and an unanswerable question always came back with
// a full page of confident-looking noise. A word that is merely common in this
// library, in whatever language, is caught by its share instead (ask.ts).
const STOPWORDS = new Set([
  'about',
  'after',
  'all',
  'also',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'been',
  'but',
  'by',
  'can',
  'did',
  'do',
  'does',
  'find',
  'for',
  'from',
  'get',
  'had',
  'has',
  'have',
  'how',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'just',
  'me',
  'my',
  'not',
  'of',
  'on',
  'or',
  'our',
  'out',
  'over',
  'save',
  'saved',
  'show',
  'so',
  'some',
  'that',
  'the',
  'their',
  'them',
  'then',
  'there',
  'these',
  'they',
  'this',
  'to',
  'up',
  'us',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
])

// What a question calls the item it wants, not what the item is about: "videos
// about makkah" found the one item that says "videos", and none of the videos.
export const KIND_WORDS = new Set(
  'article articles clip clips image images link links note notes photo photos picture pictures post posts reel reels tiktok tiktoks video videos'.split(
    ' ',
  ),
)

// For the same reason as the function words. Fewer of those that are looked for as plain text, since
// that reads every passage for each.
const MAX_TERMS = 32
const MAX_PLAIN_TERMS = 8

// Whether a short text (a title, a tag) holds a term, as the index would say.
export const holds = (text: string, { text: term, how }: Term): boolean =>
  how === 'anywhere' ? tidy(text).includes(term) : wordsOf(text.toLowerCase()).some(w => w.startsWith(term))

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

// What Ask looks for: any of these may match, each from the start of a word.
// Anywhere in one, "derg" was found inside "underground" and "der" inside
// "wonderful", which is how an out-of-library question kept finding matches for
// its rarest and most telling words. Anchoring only the start keeps the plurals
// that make this useful: "controller" still finds "controllers".
//
// A question with nothing left is asking about nothing, and finds nothing:
// best-effort noise is a worse answer than no answer.
export function askTerms(text: string): Term[] {
  const terms = new Map<string, Term>()
  for (const word of wordsOf(text.toLowerCase())) {
    // A whole sentence of Japanese is one run, and no item holds all of it.
    const parts = unspaced(word) ? [...segmenter.segment(word)].map(s => s.segment) : [word]
    for (const part of parts) {
      // One character is a letter or a particle, except where it is a word, and
      // one or two of hiragana are nearly always grammar.
      if (STOPWORDS.has(part) || /^\p{Script=Hiragana}{1,2}$/u.test(part)) continue
      if (part.length < 2 && !/\p{Script=Han}/u.test(part)) continue
      // The last time a word is used is the one that counts, for what follows.
      terms.delete(part)
      terms.set(part, { text: part, how: unspaced(part) ? 'anywhere' : 'start' })
    }
  }
  // The end is kept, because the question is there: the one before it in the
  // conversation comes first (ai/prompts.ts's retrievalQuery), and a long one
  // pushed "and Lisbon flights?" out altogether.
  const all = [...terms.values()]
  const plain = new Set(all.filter(t => t.how === 'anywhere').slice(-MAX_PLAIN_TERMS))
  return all.filter(t => t.how !== 'anywhere' || plain.has(t)).slice(-MAX_TERMS)
}
