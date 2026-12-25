import { useNavigationState } from 'expo-router/react-navigation'
import { useEffect, useRef } from 'react'
import { AccessibilityInfo, View } from 'react-native'
import { usePile } from '../../lib/data'
import { place } from '../../lib/deck'
import { sourceLabel } from '../../lib/source'
import { PAGE, radius } from '../../theme'
import { Button, Chip, Message } from '../../ui/controls'
import { Title } from '../../ui/Header'
import { Skeleton } from '../../ui/Skeleton'
import { SwipeCard } from '../../ui/SwipeCard'
import { useTabBarSpace } from '../../ui/TabBar'
import { Text } from '../../ui/Text'

// A sitting lasts while its tab is the one chosen, a card opened over it included.
// Ending it is what sends its last swipes and asks the library again, and a tab
// is never taken down by itself.
export default function Declutter() {
  const chosen = useNavigationState(tabs => tabs.routes[tabs.index].name === 'declutter')
  return chosen ? <Pile /> : <Title>Declutter</Title>
}

function Pile() {
  const bottom = useTabBarSpace()
  const { deck, looking, trouble, swipe, undo, another } = usePile()
  const { cards, past } = deck
  const [top] = cards
  // To a screen reader on a button, one card gives way to the next in silence.
  const last = useRef(top)
  useEffect(() => {
    if (top && last.current && last.current.id !== top.id)
      AccessibilityInfo.announceForAccessibility(top.title || sourceLabel(top))
    last.current = top ?? last.current
  }, [top])

  return (
    <View style={{ flex: 1, overflow: 'hidden' }}>
      <Title action={top ? <Chip label="Another topic" onPress={looking ? undefined : another} /> : null}>
        Declutter
      </Title>
      {top ? (
        <Text tone="mute" numberOfLines={1} style={{ paddingHorizontal: PAGE }}>
          {`${place(deck)} of ${deck.size} · ${deck.topic ?? 'Odds and ends'}`}
        </Text>
      ) : null}
      <View style={{ flex: 1, margin: PAGE, marginTop: 12 }}>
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
            paddingBottom: bottom + PAGE,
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
