import { CITED, cut, type Mark } from '@kothai/api/highlights'
import { parseMarkdown, type Block, type Inline, type List } from '@kothai/api/markdown'
import { Fragment, useMemo, type ComponentRef, type ReactNode } from 'react'
import { Linking, Text as RNText, View } from 'react-native'
import { ScrollView } from 'react-native-gesture-handler'
import { raised, splitCites } from '../lib/sources'
import { fonts, radius, useColors } from '../theme'
import { Picture } from './Picture'
import { Text } from './Text'

type Cites = { numbers: ReadonlyMap<number, unknown>; open: (n: number) => void }
type Drawing = {
  cites?: Cites
  marks?: Mark[]
  // Each block hands over its native view by where its words start, so a
  // highlight in the list above can be scrolled to (app/item/[id].tsx).
  place?: (at: number) => (node: Pick<ComponentRef<typeof View>, 'measureLayout'> | null) => void
}

// A saved article, a note or an answer. `cites` turns an answer's [n] into
// something to tap, `marks` are the reader's highlights.
export function Markdown({ text, ...drawing }: Drawing & { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return <Blocks blocks={blocks} {...drawing} />
}

function Blocks({ blocks, ...drawing }: Drawing & { blocks: Block[] }) {
  const c = useColors()
  return (
    <View style={{ gap: 14 }}>
      {/* biome-ignore lint/suspicious/useIterableCallbackReturn: every kind is handled, which tsc checks and Biome cannot see */}
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'p':
            return (
              <Text key={i} variant="reading" tone="dim" selectable ref={anchor(b.spans, drawing)}>
                <Spans spans={b.spans} {...drawing} />
              </Text>
            )
          case 'h':
            return (
              <Text
                key={i}
                variant={b.level <= 2 ? 'title' : 'titleSm'}
                accessibilityRole="header"
                selectable
                style={{ marginTop: 8 }}
                ref={anchor(b.spans, drawing)}
              >
                <Spans spans={b.spans} {...drawing} />
              </Text>
            )
          case 'ul':
          case 'ol':
            return <ListBlock key={i} list={b} {...drawing} />
          case 'pre':
            return (
              <ScrollView
                key={i}
                horizontal
                // Short code has nowhere to go: the swipe is for the next save.
                alwaysBounceHorizontal={false}
                style={{ backgroundColor: c.panel, borderRadius: radius.tile }}
                contentContainerStyle={{ padding: 14 }}
              >
                <Text
                  variant="meta"
                  selectable
                  style={{ fontFamily: fonts.mono }}
                  ref={b.at === undefined ? undefined : drawing.place?.(b.at)}
                >
                  {b.at === undefined ? b.text : <Marked text={b.text} at={b.at} marks={drawing.marks} />}
                </Text>
              </ScrollView>
            )
          case 'img':
            return <Picture key={i} path={b.src} alt={b.alt} style={{ borderRadius: radius.tile }} />
          case 'quote':
            return (
              <View key={i} style={{ borderLeftWidth: 2, borderLeftColor: c.line, paddingLeft: 14 }}>
                <Blocks blocks={b.blocks} {...drawing} />
              </View>
            )
        }
      })}
    </View>
  )
}

function ListBlock({ list, ...drawing }: Drawing & { list: List }) {
  return (
    <View style={{ gap: 8 }}>
      {list.items.map((item, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
          <Text variant="reading" tone="mute" style={{ minWidth: 14 }}>
            {list.kind === 'ol' ? `${list.start + i}.` : '•'}
          </Text>
          <View style={{ flex: 1, gap: 8 }}>
            <Text variant="reading" tone="dim" selectable ref={anchor(item.spans, drawing)}>
              <Spans spans={item.spans} {...drawing} />
            </Text>
            {item.sub ? <ListBlock list={item.sub} {...drawing} /> : null}
          </View>
        </View>
      ))}
    </View>
  )
}

function anchor(spans: Inline[], { place }: Drawing) {
  const at = firstAt(spans)
  return at === undefined ? undefined : place?.(at)
}

// Where a block's words start in the source: its first span that knows.
function firstAt(spans: Inline[]): number | undefined {
  for (const s of spans) {
    const at = 'spans' in s ? firstAt(s.spans) : 'at' in s ? s.at : undefined
    if (at !== undefined) return at
  }
}

// The words at `at`, tinted where a highlight covers them, and underlined too
// where it is the passage a citation opened, as on the web. React Native's own
// Text, nested: ours would set its own size and ink over the paragraph's.
export function Marked({ text, at, marks = [] }: { text: string; at: number; marks?: Mark[] }): ReactNode {
  const c = useColors()
  return cut(text, at, marks).map(p =>
    p.mark ? (
      <RNText
        key={p.at}
        style={{ backgroundColor: c.highlight, textDecorationLine: p.mark === CITED ? 'underline' : 'none' }}
      >
        {p.text}
      </RNText>
    ) : (
      p.text
    ),
  )
}

function Spans({ spans, ...drawing }: Drawing & { spans: Inline[] }): ReactNode {
  const { cites, marks } = drawing
  const c = useColors()
  // biome-ignore lint/suspicious/useIterableCallbackReturn: as in Blocks
  return spans.map((s, i) => {
    switch (s.kind) {
      case 'text':
        return cites ? (
          <Cited key={i} text={s.text} cites={cites} />
        ) : (
          <Marked key={i} text={s.text} at={s.at} marks={marks} />
        )
      case 'strong':
        return (
          <Text key={i} variant="reading" style={{ fontFamily: fonts.medium }}>
            <Spans spans={s.spans} {...drawing} />
          </Text>
        )
      case 'em':
        return (
          <Text key={i} variant="reading" tone="dim" style={{ fontStyle: 'italic' }}>
            <Spans spans={s.spans} {...drawing} />
          </Text>
        )
      case 'code':
        return (
          <Text
            key={i}
            variant="copy"
            // Its paragraph's line height, as for Cited below.
            style={{ lineHeight: undefined, fontFamily: fonts.mono, backgroundColor: c.panel }}
          >
            <Marked text={s.text} at={s.at} marks={marks} />
          </Text>
        )
      case 'link':
        return (
          <Text
            key={i}
            variant="reading"
            accessibilityRole="link"
            onPress={() => Linking.openURL(s.href)}
            style={{ textDecorationLine: 'underline' }}
          >
            {/* No `at`: the words are not the source as written, so none can be marked. */}
            {s.at === undefined ? s.text : <Marked text={s.text} at={s.at} marks={marks} />}
          </Text>
        )
      case 'br':
        return '\n'
    }
  })
}

// React Native's own Text, as in Marked: ours has a line height, and on Android a
// list item that opened with a citation took it for every line it had.
function Cited({ text, cites }: { text: string; cites: Cites }) {
  const c = useColors()
  const parts = splitCites(text, cites.numbers)
  return parts.map((part, i) =>
    typeof part === 'string' ? (
      <Fragment key={i}>{part}</Fragment>
    ) : (
      <RNText
        key={i}
        accessibilityRole="link"
        accessibilityLabel={`Source ${part}`}
        onPress={() => cites.open(part)}
        style={{ color: c.mute }}
      >
        {/* A thin space here let iPhone show [1][2] as 12, and break between them. */}
        {`${typeof parts[i - 1] === 'number' ? '\u00a0' : ''}${raised(part)}`}
      </RNText>
    ),
  )
}
