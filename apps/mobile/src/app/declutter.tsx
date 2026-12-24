import { Redirect, Stack } from 'expo-router'
import { useEffect, useRef } from 'react'
import { AccessibilityInfo, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAccount } from '../lib/account'
import { usePile } from '../lib/data'
import { place } from '../lib/deck'
import { sourceLabel } from '../lib/source'
import { PAGE, radius } from '../theme'
import { Button, Chip, Message } from '../ui/controls'
import { Bar } from '../ui/Header'
import { Skeleton } from '../ui/Skeleton'
import { SwipeCard } from '../ui/SwipeCard'

export default function Declutter() {
  const { at } = useAccount()
  // Signed out with this up, or opened from a link before connecting.
  return at ? <Deck /> : <Redirect href="/connect" />
}

function Deck() {
  const insets = useSafeAreaInsets()
  const { deck, looking, trouble, swipe, undo, another } = usePile()
  const { cards, past } = deck
  const [top] = cards
  // The bar cuts a long title at its end, which is where the count is.
  const topic = deck.topic ?? 'Odds and ends'
  const name = topic.length > 20 ? `${topic.slice(0, 19).trimEnd()}…` : topic

  // To a screen reader on a button, one card gives way to the next in silence.
  const last = useRef(top)
  useEffect(() => {
    if (top && last.current && last.current.id !== top.id)
      AccessibilityInfo.announceForAccessibility(top.title || sourceLabel(top))
    last.current = top ?? last.current
  }, [top])

  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      {/* On iOS 26 a swipe right anywhere goes back, which is also how a card is kept. */}
      <Stack.Screen options={{ fullScreenGestureEnabled: false }} />
      <Bar title={top ? `${name} · ${place(deck)} of ${deck.size}` : 'Declutter'}>
        {top ? (
          <View style={{ paddingRight: PAGE - 4 }}>
            <Chip label="Another topic" onPress={looking ? undefined : another} />
          </View>
        ) : null}
      </Bar>
      <View style={{ flex: 1, margin: PAGE, marginTop: 8 }}>
        {top ? null : looking ? (
          <Skeleton height={0} style={{ flex: 1, borderRadius: radius.card }} />
        ) : trouble ? (
          <Message title="Couldn't load a pile" body={trouble} action={{ label: 'Try again', onPress: another }} />
        ) : (
          <Message title="Nothing old left to sort" />
        )}
        {/* From the bottom up. The last few swiped stay, for as long as they
            fly and for Undo, in an order no swipe changes: a card moved in the
            tree is taken off the screen and put back. */}
        {[...past.slice(-3), ...cards.slice(0, 2).map(item => ({ item, side: null }))]
          .reverse()
          .map(({ item, side }) => (
            <SwipeCard key={item.id} item={item} gone={side} top={item === top} onSwipe={swipe} />
          ))}
      </View>
      {top || past.length ? (
        <View
          style={{
            flexDirection: 'row',
            gap: 8,
            paddingHorizontal: PAGE,
            paddingBottom: Math.max(insets.bottom, PAGE),
          }}
        >
          <Button
            tone="line"
            label="Let go"
            disabled={!top}
            onPress={() => swipe('letGo', top.id)}
            style={{ flex: 1 }}
          />
          <Button tone="line" label="Undo" disabled={!past.length} onPress={undo} />
          <Button label="Keep" disabled={!top} onPress={() => swipe('keep', top.id)} style={{ flex: 1 }} />
        </View>
      ) : null}
    </View>
  )
}
