// The board's search rule, over the text of one card. The client half of
// boardTerms in apps/server/find/words.ts: web and server share no code, so the
// rule is written twice and test/search-parity.test.ts holds them together.

const UNSPACED = '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}'
const IS_UNSPACED = new RegExp(`^[${UNSPACED}]`, 'u')
// A run of letters, numbers and marks, ending where such a script begins or
// ends. No lookbehind: Safari before 16.4 refuses the whole file over one.
const KEPT = '[\\p{L}\\p{N}\\p{Co}\\p{Mn}\\p{Mc}]'
const WORD = new RegExp(`(?:(?=[${UNSPACED}])${KEPT})+|(?:(?![${UNSPACED}])${KEPT})+`, 'gu')

// Accents and case do not count, nor the marks that only ask for a colour emoji.
const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f\uFE00-\uFE0F]/g, '')
    .normalize('NFC')
    .toLowerCase()
const wordsOf = (s: string): string[] => plain(s).match(WORD) ?? []

// Every word of `search` is in `text`, the last one as far as it is typed.
export function matchesWords(text: string, search: string): boolean {
  const words = wordsOf(search)
  if (!words.length) return plain(text).includes(plain(search).trim())
  const have = new Set(wordsOf(text))
  return words.every((w, i) => {
    if (IS_UNSPACED.test(w)) return plain(text).includes(w)
    return have.has(w) || (i === words.length - 1 && [...have].some(h => h.startsWith(w)))
  })
}
