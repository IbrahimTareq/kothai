import { citeTable, type Item } from '@kothai/api'
import { useLocalSearchParams, router } from 'expo-router'
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react'
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native'
import Animated from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { sourceLabel } from '../../lib/source'
import { citeParams, splitSources } from '../../lib/sources'
import { useChat, type Turn } from '../../lib/useChat'
import { PAGE, radius, useColors } from '../../theme'
import { BottomSheet } from '../../ui/BottomSheet'
import { Button, Message } from '../../ui/controls'
import { Composer } from '../../ui/Composer'
import { DidLine } from '../../ui/DidLine'
import { Bar } from '../../ui/Header'
import { KeyboardAvoider } from '../../ui/KeyboardAvoider'
import { Markdown } from '../../ui/Markdown'
import { Picture } from '../../ui/Picture'
import { ShownSaves } from '../../ui/Shown'
import { Skeleton, useBreath } from '../../ui/Skeleton'
import { Text } from '../../ui/Text'

// A card opens the save itself; a number in the answer opens the passage it names.
const openItem = (item: Item) => router.push({ pathname: '/item/[id]', params: { id: item.id } })

export default function Chat() {
  // `item`: a new chat about that save alone.
  const { id, q, item } = useLocalSearchParams<{ id: string; q?: string; item?: string }>()
  const insets = useSafeAreaInsets()
  const chat = useChat(id, item)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  // Follows the answer down until the reader scrolls up to read.
  const follow = useRef(true)
  // Saves shown as the answer are looked at from the top: followed to their end,
  // the line about them and the best of them were off the screen.
  const lastAt = useRef(0)
  const last = chat.turns.at(-1)
  const keepUp = () => {
    if (!follow.current) return
    if (last?.show) scroll.current?.scrollTo({ y: lastAt.current - PAGE, animated: false })
    else scroll.current?.scrollToEnd({ animated: false })
  }
  // Kept once closed: the sheet still shows it while it slides away.
  const [sources, setSources] = useState<{ turn?: Turn; open: boolean }>({ open: false })

  const first = useRef(q)
  const { ask } = chat
  useEffect(() => {
    const question = first.current
    first.current = undefined
    if (question) ask(question)
  })

  return (
    <KeyboardAvoider>
      <Bar title={chat.title ?? (item ? 'Ask about this' : undefined)} />
      <ScrollView
        ref={scroll}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: PAGE, gap: 36 }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={({ nativeEvent: e }) => {
          follow.current = e.contentOffset.y + e.layoutMeasurement.height > e.contentSize.height - 80
        }}
        onContentSizeChange={keepUp}
      >
        {chat.saved.isError ? (
          <Message
            title="Couldn't open this chat"
            body={chat.saved.error.message}
            action={{ label: 'Try again', onPress: () => chat.saved.refetch() }}
          />
        ) : chat.saved.isLoading ? (
          <Waiting />
        ) : (
          chat.turns.map(t => (
            <TurnView
              key={t.key}
              turn={t}
              onPlace={
                t === last
                  ? y => {
                      lastAt.current = y
                      keepUp()
                    }
                  : undefined
              }
              openSources={chat.aboutOne ? undefined : () => setSources({ turn: t, open: true })}
              retry={() => ask(t.question)}
              did={
                t.show?.did && (
                  <DidLine did={t.show.did} undone={chat.undone.includes(t.show.did.id)} undo={chat.undo} />
                )
              }
            />
          ))
        )}
      </ScrollView>
      <Composer
        placeholder={chat.aboutOne ? 'Ask about this' : undefined}
        autoFocus={!!item}
        bottom={insets.bottom}
        onStop={chat.stop}
        onSend={question => {
          follow.current = true
          ask(question)
        }}
      />
      <SourcesSheet {...sources} onClose={() => setSources(s => ({ ...s, open: false }))} />
    </KeyboardAvoider>
  )
}

function Waiting() {
  return (
    <View accessible accessibilityLabel="Loading" style={{ gap: 12 }}>
      <Skeleton height={14} />
      <Skeleton height={14} width="92%" />
      <Skeleton height={14} width="55%" />
    </View>
  )
}

function Thinking() {
  const breath = useBreath()
  return (
    <Animated.View style={breath} accessibilityLiveRegion="polite">
      <Text variant="reading" tone="mute">
        Kothai is thinking
      </Text>
    </Animated.View>
  )
}

function TurnView({
  turn,
  onPlace,
  openSources,
  retry,
  did,
}: {
  turn: Turn
  onPlace?: (y: number) => void // where it is in the chat
  openSources?: () => void
  retry: () => void
  did?: ReactNode // what it did, over the saves it did it to
}) {
  const c = useColors()
  const table = citeTable(turn.sources)
  const settled = turn.state !== 'waiting' && turn.state !== 'writing'
  return (
    <View style={{ gap: 20 }} onLayout={onPlace && (e => onPlace(e.nativeEvent.layout.y))}>
      <View
        style={{
          alignSelf: 'flex-end',
          maxWidth: '85%',
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderRadius: radius.composer,
          backgroundColor: c.panel,
        }}
      >
        <Text variant="lead" selectable accessibilityRole="header">
          {turn.question}
        </Text>
      </View>
      {turn.state === 'waiting' ? <Thinking /> : null}
      {turn.answer ? (
        <Markdown
          text={turn.answer}
          cites={{
            numbers: table,
            // Only a number in the table is drawn as one to tap (splitCites).
            open: n => router.push({ pathname: '/item/[id]', params: citeParams(table.get(n)!) }),
          }}
        />
      ) : null}
      {did}
      {turn.state === 'stopped' ? (
        <Text variant="meta" tone="mute">
          Stopped
        </Text>
      ) : null}
      {turn.state === 'failed' ? (
        <View style={{ gap: 12, alignItems: 'flex-start' }}>
          <Text tone="danger">{turn.error}</Text>
          <Button tone="line" label="Ask again" onPress={retry} />
        </View>
      ) : null}
      {turn.show ? (
        <ShownSaves items={turn.sources} all={turn.show.all} />
      ) : settled && openSources && turn.sources.length ? (
        <SourcesLine turn={turn} onPress={openSources} />
      ) : null}
    </View>
  )
}

// What an answer was drawn from, in one line. A card for each was longer than
// the answer over it, and the page read as a list of saves.
function SourcesLine({ turn, onPress }: { turn: Turn; onPress: () => void }) {
  const c = useColors()
  const { cited, others } = splitSources(turn.answer, turn.sources)
  const items = cited.length ? cited.map(s => s.item) : others
  const thumbs = items.filter(i => i.thumb).slice(0, 3)
  const count = `${items.length} ${items.length === 1 ? 'source' : 'sources'}`
  return (
    <Pressable
      onPress={onPress}
      hitSlop={12}
      accessibilityRole="button"
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {thumbs.length ? (
        <View style={{ flexDirection: 'row' }}>
          {thumbs.map((item, i) => (
            <Picture
              key={item.id}
              path={item.thumb}
              ratio={1}
              // The page's own colour, so each is cut out of the one under it.
              style={{
                width: 24,
                marginLeft: i ? -8 : 0,
                borderWidth: 2,
                borderColor: c.bg,
                borderRadius: radius.tile,
                backgroundColor: c.bg,
              }}
            />
          ))}
        </View>
      ) : null}
      <Text variant="meta" tone="mute">
        {cited.length ? count : `${count} searched`}
      </Text>
    </Pressable>
  )
}

function SourcesSheet({ turn, open, onClose }: { turn?: Turn; open: boolean; onClose: () => void }) {
  const { height } = useWindowDimensions()
  const { cited, others } = splitSources(turn?.answer ?? '', turn?.sources ?? [])
  const show = (item: Item) => {
    onClose()
    openItem(item)
  }
  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      scroll
      maxHeight={height * 0.75}
      header={
        <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 8 }}>
          {cited.length ? 'Sources' : 'Sources searched'}
        </Text>
      }
    >
      {cited.map(({ n, item }) => (
        <Source key={item.id} item={item} n={n} onPress={() => show(item)} />
      ))}
      {cited.length && others.length ? (
        <Text variant="meta" tone="mute" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 4 }}>
          Also considered
        </Text>
      ) : null}
      {others.map(item => (
        <Source key={item.id} item={item} onPress={() => show(item)} />
      ))}
    </BottomSheet>
  )
}

function Source({ item, n, onPress }: { item: Item; n?: number; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${n ? `Source ${n}: ` : ''}${item.title}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 8,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {/* Empty without a picture, so every title starts at one edge. */}
      <Picture path={item.thumb} ratio={1} style={{ width: 44, borderRadius: radius.tile }} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="ui" numberOfLines={2}>
          {item.title || sourceLabel(item)}
        </Text>
        <Text variant="meta" tone="mute" numberOfLines={1}>
          {sourceLabel(item)}
        </Text>
      </View>
      {n ? (
        <Text variant="label" tone="mute">
          {n}
        </Text>
      ) : null}
    </Pressable>
  )
}
