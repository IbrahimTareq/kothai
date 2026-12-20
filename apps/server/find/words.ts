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
