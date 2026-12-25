import { citeTable, type Item } from '@kothai/api'
import { useLocalSearchParams, router } from 'expo-router'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { sourceLabel } from '../../lib/source'
import { citeParams, splitSources } from '../../lib/sources'
import { useChat, type Turn } from '../../lib/useChat'
import { PAGE, radius, useColors } from '../../theme'
import { Button, Message } from '../../ui/controls'
import { Composer } from '../../ui/Composer'
import { Bar } from '../../ui/Header'
import { KeyboardAvoider } from '../../ui/KeyboardAvoider'
import { Markdown } from '../../ui/Markdown'
import { Picture } from '../../ui/Picture'
import { Skeleton } from '../../ui/Skeleton'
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
        onContentSizeChange={() => follow.current && scroll.current?.scrollToEnd({ animated: false })}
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
          chat.turns.map(t => <TurnView key={t.key} turn={t} sources={!chat.aboutOne} retry={() => ask(t.question)} />)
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

function TurnView({ turn, sources, retry }: { turn: Turn; sources: boolean; retry: () => void }) {
  const [showOthers, setShowOthers] = useState(false)
  const { cited, others } = splitSources(turn.answer, turn.sources)
  const table = citeTable(turn.sources)
  const settled = sources && turn.state !== 'waiting' && turn.state !== 'writing'
  return (
    <View style={{ gap: 18 }}>
      <Text variant="title" selectable accessibilityRole="header">
        {turn.question}
      </Text>
      {turn.state === 'waiting' ? <Waiting /> : null}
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
      {settled && cited.length ? (
        <View style={{ gap: 8 }}>
          {cited.map(({ n, item }) => (
            <Source key={item.id} item={item} n={n} />
          ))}
        </View>
      ) : null}
      {settled && others.length ? (
        <View style={{ gap: 8 }}>
          <Pressable
            onPress={() => setShowOthers(v => !v)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityState={{ expanded: showOthers }}
          >
            <Text variant="meta" tone="mute">
              {cited.length ? 'Also considered' : 'Sources searched'} {others.length}
            </Text>
          </Pressable>
          {showOthers ? others.map(item => <Source key={item.id} item={item} />) : null}
        </View>
      ) : null}
    </View>
  )
}

function Source({ item, n }: { item: Item; n?: number }) {
  const c = useColors()
  return (
    <Pressable
      onPress={() => openItem(item)}
      accessibilityRole="button"
      accessibilityLabel={`${n ? `Source ${n}: ` : ''}${item.title}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 10,
        borderWidth: 1,
        borderColor: c.line2,
        borderRadius: radius.tile,
        backgroundColor: c.raise,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {item.thumb ? <Picture path={item.thumb} ratio={1} style={{ width: 48, borderRadius: radius.tile }} /> : null}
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
