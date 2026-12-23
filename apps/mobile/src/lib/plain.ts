import { parseMarkdown, type Block, type Inline, type List } from '@kothai/api/markdown'

const words = (spans: Inline[]): string =>
  spans.map(s => (s.kind === 'br' ? '\n' : 'spans' in s ? words(s.spans) : s.text)).join('')
const lines = (list: List): string[] => list.items.flatMap(i => [words(i.spans), ...(i.sub ? lines(i.sub) : [])])
const say = (b: Block): string[] => {
  switch (b.kind) {
    case 'ul':
    case 'ol':
      return lines(b)
    case 'quote':
      return b.blocks.flatMap(say)
    case 'pre':
      return [b.text]
    case 'img':
      return []
    default:
      return [words(b.spans)]
  }
}

// A card has a few lines for a note: its words, without the marks.
export const plainText = (text: string) => parseMarkdown(text).flatMap(say).join('\n')

// A title as a file's name: a slash would make a folder, and a long one is refused.
export const fileName = (title: string) =>
  Array.from(title.replace(/[\p{Cc}/\\:*?"<>|%#]+/gu, ' ').replace(/^[.\s]+/, ''))
    .slice(0, 60)
    .join('')
    .trim() || 'Document'
