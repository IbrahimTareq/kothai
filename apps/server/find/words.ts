// What counts as a word, for what is indexed and for what is looked up. The
// two have to agree, so both are decided here.

// Scripts written without spaces between words. The word index would keep a
// whole sentence of them as one word, so they are looked for as plain text
// instead. By script extension, so marks shared by kana are included.
const UNSPACED = '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}'
const BORDER = new RegExp(`(?<=[${UNSPACED}])(?=[^${UNSPACED}\\s])|(?<=[^${UNSPACED}\\s])(?=[${UNSPACED}])`, 'gu')

// What goes into the word index. "使用React开发" is one word to it, and a search
// for "React" found nothing.
export const spaced = (text: string): string => text.replace(BORDER, ' ')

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
const wordsOf = (text: string): string[] => spaced(text.normalize('NFC')).match(WORD) ?? []

// What a search of the board looks for: every word, the last as far as it has
// been typed. An emoji or a symbol on its own has no words, and is text to find.
// apps/web/domain/searchWords.ts says the same for the client; a parity test
// holds the two together.
export function boardTerms(text: string): Term[] {
  const words = wordsOf(text)
  if (!words.length) return text.trim() ? [{ text: text.trim(), how: 'anywhere' }] : []
  return words.map((w, i) => ({
    text: w,
    how: unspaced(w) ? 'anywhere' : i === words.length - 1 ? 'start' : 'word',
  }))
}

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

// A whole page pasted as a question would otherwise be looked up word by word,
// and hold up everyone else meanwhile.
const MAX_TERMS = 32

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
      // One character is a letter or a particle, except where it is a word.
      if (STOPWORDS.has(part) || (part.length < 2 && !/\p{Script=Han}/u.test(part))) continue
      terms.set(part, { text: part, how: unspaced(part) ? 'anywhere' : 'start' })
    }
  }
  return [...terms.values()].slice(0, MAX_TERMS)
}
