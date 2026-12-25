import type { Item } from '@kothai/api'
import { useNavigationState } from 'expo-router/react-navigation'
import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { usePile } from '../../lib/data'
import { place, undecided, type Deck, type Side } from '../../lib/deck'
import { haptics } from '../../lib/haptics'
import { sourceLabel } from '../../lib/source'
import { useBringBack } from '../../lib/useBringBack'
import { fonts, PAGE, radius, useColors } from '../../theme'
import { BringBack } from '../../ui/BringBack'
import { Button, IconButton, Message } from '../../ui/controls'
import { Icon } from '../../ui/Icon'
import { Picture } from '../../ui/Picture'
import { Skeleton } from '../../ui/Skeleton'
import { SwipeCard } from '../../ui/SwipeCard'
import { useTabBarSpace } from '../../ui/TabBar'
import { Text } from '../../ui/Text'

// A sitting lasts while its tab is the one chosen, a card opened over it included.
// Ending it is what sends its last swipes and asks the library again, and a tab
// is never taken down by itself.
export default function Declutter() {
  const chosen = useNavigationState(tabs => tabs.routes[tabs.index].name === 'declutter')
  return chosen ? <Pile /> : null
}

const POOL = 'Odds and ends'
const PILE = 3 // how many are seen lying there

// A small pile of old saves, the top one to decide on, and little else: a title,
// a count, a third button and a boxed card had all stood around it.
function Pile() {
  const c = useColors()
  const insets = useSafeAreaInsets()
  const bottom = useTabBarSpace()
  const { deck, looking, trouble, swipe, undo, another, restore } = usePile()
  const { cards, past } = deck
  const [top] = cards

  // The sitting deals the next pile as soon as one is done. It waits here, unseen,
  // until it is asked for: a pile that ran on into the next was never finished.
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set())
  const mine = past.filter(p => !seen.has(p.item.id))
  const ended = mine.length > 0 && (!top || place(deck) === 1)
  const done = useRef(POOL)
  if (top && !ended) done.current = deck.topic ?? POOL
  const next = () => setSeen(new Set(past.map(p => p.item.id)))

  // How far the top card is pulled to a side, which its button shows (Choice).
  const pull = useSharedValue(0)
  useEffect(() => pull.set(withTiming(0, { duration: 220 })), [top?.id, pull])

  // Asked for with the first pile, to be there when it ends and not push it up.
  const { picks, hide } = useBringBack(!looking && !trouble)

  // To a screen reader on a button, one card gives way to the next in silence.
  const last = useRef(top)
  useEffect(() => {
    if (top && !ended && last.current && last.current.id !== top.id)
      AccessibilityInfo.announceForAccessibility(top.title || sourceLabel(top))
    last.current = top ?? last.current
  }, [top, ended])

  return (
    <View style={{ flex: 1, overflow: 'hidden', paddingTop: insets.top }}>
      <View style={{ height: 52, justifyContent: 'center', alignItems: 'center' }}>
        {top && !ended ? (
          <Pressable
            onPress={() => {
              next()
              another()
            }}
            disabled={looking}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={`${deck.topic ?? POOL}, ${place(deck)} of ${deck.size}. Another topic`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              maxWidth: '60%',
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text variant="ui" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
              {deck.topic ?? POOL}
            </Text>
            <Icon name="forward" size={12} color={c.mute} />
          </Pressable>
        ) : null}
        {mine.length && !ended ? (
          <View style={{ position: 'absolute', right: 4 }}>
            <IconButton icon="undo" size={18} color={c.mute} label="Undo" onPress={undo} />
          </View>
        ) : null}
      </View>
      <View style={{ flex: 1, marginHorizontal: PAGE }}>
        {ended ? (
          <Ending
            topic={done.current}
            past={mine}
            more={!!top || looking || !!trouble}
            onMore={() => {
              next()
              if (trouble) another()
            }}
            onRestore={restore}
          />
        ) : top ? null : looking ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Skeleton width="62%" height={380} style={{ borderRadius: radius.tile }} />
          </View>
        ) : trouble ? (
          <Message title="Couldn't load a pile" body={trouble} action={{ label: 'Try again', onPress: another }} />
        ) : (
          <Message title="Nothing old left to sort" />
        )}
        {/* From the bottom up. The last few swiped stay, for as long as they
            fly and for Undo, in an order no swipe changes: a card moved in the
            tree is taken off the screen and put back. */}
        {[...past.slice(-3), ...(ended ? [] : cards.slice(0, PILE)).map(item => ({ item, side: null }))]
          .reverse()
          .map(({ item, side }) => (
            <SwipeCard
              key={item.id}
              item={item}
              gone={side}
              top={item === top && !ended}
              depth={side ? 0 : cards.indexOf(item)}
              pull={pull}
              onSwipe={swipe}
            />
          ))}
      </View>
      {ended || (!top && !looking && !trouble) ? <BringBack picks={undecided(picks, past)} hide={hide} /> : null}
      {/* Alike until a card is pulled, so that neither is the answer expected. */}
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'center',
          gap: 12,
          minHeight: 46,
          marginTop: 16,
          marginBottom: bottom + 20,
        }}
      >
        {top && !ended ? (
          <>
            <Choice side="letGo" pull={pull} onPress={() => swipe('letGo', top.id)} />
            <Choice side="keep" pull={pull} onPress={() => swipe('keep', top.id)} />
          </>
        ) : null}
      </View>
    </View>
  )
}

const CHOICE = { width: 132, height: 46 }

// One of the two answers. It fills from the middle of the screen outwards as the
// card is pulled its way, and is full where letting go decides it.
function Choice({ side, pull, onPress }: { side: Side; pull: SharedValue<number>; onPress: () => void }) {
  const c = useColors()
  const keep = side === 'keep'
  const label = keep ? 'Keep' : 'Let go'
  const edge = keep ? { left: 0 } : { right: 0 }
  const fill = useAnimatedStyle(() => ({ width: CHOICE.width * Math.max(0, keep ? pull.get() : -pull.get()) }))
  const centred = { ...CHOICE, alignItems: 'center', justifyContent: 'center' } as const
  const said = { fontFamily: fonts.medium }
  return (
    <Pressable
      onPress={() => {
        haptics.tap()
        onPress()
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        ...centred,
        borderRadius: radius.pill,
        overflow: 'hidden',
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text variant="ui" maxFontSizeMultiplier={1.4} style={said}>
        {label}
      </Text>
      <View style={[StyleSheet.absoluteFill, { borderWidth: 1, borderColor: c.line, borderRadius: radius.pill }]} />
      {/* The word again in the fill's own ink, so that it turns where the fill has reached. */}
      <Animated.View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          { position: 'absolute', top: 0, bottom: 0, overflow: 'hidden', backgroundColor: keep ? c.ok : c.danger },
          edge,
          fill,
        ]}
      >
        <View style={[{ position: 'absolute', top: 0 }, centred, edge]}>
          <Text variant="ui" tone="onAccent" maxFontSizeMultiplier={1.4} style={said}>
            {label}
          </Text>
        </View>
      </Animated.View>
    </Pressable>
  )
}

const SHOWN = 4

// Where a pile stops: what became of it, and a way back for what was let go.
function Ending({
  topic,
  past,
  more,
  onMore,
  onRestore,
}: {
  topic: string
  past: Deck['past']
  more: boolean
  onMore: () => void
  onRestore: (id: string) => void
}) {
  const c = useColors()
  const gone = past.filter(p => p.side === 'letGo').map(p => p.item)
  const kept = past.length - gone.length
  const said = !gone.length
    ? 'You kept them all.'
    : !kept
      ? 'You let them all go.'
      : `You kept ${kept} and let go of ${gone.length}.`
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 28 }}>
      <View style={{ gap: 8 }} accessibilityLiveRegion="polite">
        <Text variant="title" accessibilityRole="header" style={{ textAlign: 'center' }}>
          {`That's ${topic} sorted`}
        </Text>
        <Text tone="mute" style={{ textAlign: 'center' }}>
          {said}
        </Text>
      </View>
      {gone.length ? (
        <View style={{ gap: 12, alignItems: 'center' }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {gone.slice(-SHOWN).map(item => (
              <Thumb key={item.id} item={item} onPress={() => onRestore(item.id)} />
            ))}
          </View>
          <Text variant="meta" tone="mute" style={{ textAlign: 'center' }}>
            In the trash for 30 days. Press one to bring it back.
          </Text>
        </View>
      ) : null}
      {more ? (
        <Button tone="line" label="Another topic" onPress={onMore} />
      ) : (
        <Text variant="meta" style={{ color: c.mute }}>
          Nothing else old to sort
        </Text>
      )}
    </View>
  )
}

function Thumb({ item, onPress }: { item: Item; onPress: () => void }) {
  const c = useColors()
  const name = item.title || sourceLabel(item)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Bring back ${name}`}
      style={({ pressed }) => ({ opacity: pressed ? 1 : 0.6 })}
    >
      {item.thumb ? (
        <Picture path={item.thumb} ratio={3 / 4} style={{ width: 64, borderRadius: radius.tile }} />
      ) : (
        <View style={{ width: 64, height: 85, padding: 6, borderRadius: radius.tile, backgroundColor: c.panel }}>
          <Text variant="label" numberOfLines={5}>
            {name}
          </Text>
        </View>
      )}
    </Pressable>
  )
}
