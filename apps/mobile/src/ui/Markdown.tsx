import { parseMarkdown, type Block, type Inline, type List } from '@kothai/api/markdown'
import { Fragment, useMemo, type ReactNode } from 'react'
import { Linking, ScrollView, View } from 'react-native'
import { splitCites } from '../lib/sources'
import { fonts, radius, useColors } from '../theme'
import { Picture } from './Picture'
import { Text } from './Text'

// A saved article, a note or an answer. `cites` turns an answer's [n] into
// something to tap.
export function Markdown({ text, cites }: { text: string; cites?: { count: number; open: (n: number) => void } }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return <Blocks blocks={blocks} cites={cites} />
}
type Cites = Parameters<typeof Markdown>[0]['cites']

function Blocks({ blocks, cites }: { blocks: Block[]; cites?: Cites }) {
  const c = useColors()
  return (
    <View style={{ gap: 14 }}>
      {/* biome-ignore lint/suspicious/useIterableCallbackReturn: every kind is handled, which tsc checks and Biome cannot see */}
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'p':
            return (
              <Text key={i} variant="reading" tone="dim" selectable>
                <Spans spans={b.spans} cites={cites} />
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
              >
                <Spans spans={b.spans} cites={cites} />
              </Text>
            )
          case 'ul':
          case 'ol':
            return <ListBlock key={i} list={b} cites={cites} />
          case 'pre':
            return (
              <ScrollView
                key={i}
                horizontal
                style={{ backgroundColor: c.panel, borderRadius: radius.tile }}
                contentContainerStyle={{ padding: 14 }}
              >
                <Text variant="meta" selectable style={{ fontFamily: fonts.mono }}>
                  {b.text}
                </Text>
              </ScrollView>
            )
          case 'img':
            return <Picture key={i} path={b.src} alt={b.alt} style={{ borderRadius: radius.tile }} />
          case 'quote':
            return (
              <View key={i} style={{ borderLeftWidth: 2, borderLeftColor: c.line, paddingLeft: 14 }}>
                <Blocks blocks={b.blocks} cites={cites} />
              </View>
            )
        }
      })}
    </View>
  )
}

function ListBlock({ list, cites }: { list: List; cites?: Cites }) {
  return (
    <View style={{ gap: 8 }}>
      {list.items.map((item, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
          <Text variant="reading" tone="mute" style={{ minWidth: 14 }}>
            {list.kind === 'ol' ? `${list.start + i}.` : '•'}
          </Text>
          <View style={{ flex: 1, gap: 8 }}>
            <Text variant="reading" tone="dim" selectable>
              <Spans spans={item.spans} cites={cites} />
            </Text>
            {item.sub ? <ListBlock list={item.sub} cites={cites} /> : null}
          </View>
        </View>
      ))}
    </View>
  )
}

function Spans({ spans, cites }: { spans: Inline[]; cites?: Cites }): ReactNode {
  const c = useColors()
  // biome-ignore lint/suspicious/useIterableCallbackReturn: as in Blocks
  return spans.map((s, i) => {
    switch (s.kind) {
      case 'text':
        return cites ? <Cited key={i} text={s.text} cites={cites} /> : <Fragment key={i}>{s.text}</Fragment>
      case 'strong':
        return (
          <Text key={i} variant="reading" style={{ fontFamily: fonts.medium }}>
            <Spans spans={s.spans} cites={cites} />
          </Text>
        )
      case 'em':
        return (
          <Text key={i} variant="reading" tone="dim" style={{ fontStyle: 'italic' }}>
            <Spans spans={s.spans} cites={cites} />
          </Text>
        )
      case 'code':
        return (
          <Text key={i} variant="copy" style={{ fontFamily: fonts.mono, backgroundColor: c.panel }}>
            {s.text}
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
            {s.text}
          </Text>
        )
      case 'br':
        return '\n'
    }
  })
}

function Cited({ text, cites }: { text: string; cites: NonNullable<Cites> }) {
  const c = useColors()
  return splitCites(text, cites.count).map((part, i) =>
    typeof part === 'string' ? (
      <Fragment key={i}>{part}</Fragment>
    ) : (
      <Text
        key={i}
        variant="meta"
        accessibilityRole="link"
        accessibilityLabel={`Source ${part}`}
        onPress={() => cites.open(part)}
        style={{ fontFamily: fonts.mono, backgroundColor: c.panel }}
      >
        {`\u00a0${part}\u00a0`}
      </Text>
    ),
  )
}
