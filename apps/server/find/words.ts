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
