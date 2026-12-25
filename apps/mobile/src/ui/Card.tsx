import type { Item } from '@kothai/api'
import { findsLine } from '@kothai/api/found'
import { router } from 'expo-router'
import { memo } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { haptics } from '../lib/haptics'
import { plainText } from '../lib/plain'
import { isAwaitingContent, isMediaFirst, sourceLabel } from '../lib/source'
import { radius, useColors } from '../theme'
import { Icon, type IconName } from './Icon'
import { Picture } from './Picture'
import { Skeleton } from './Skeleton'
import { Text } from './Text'

const MARK: Partial<Record<string, IconName>> & Record<Item['type'], IconName> = {
  link: 'article',
  video: 'play',
  image: 'photo',
  pdf: 'pdf',
  note: 'note',
  audio: 'audio',
}
// A newer server can save kinds this app has not heard of: drawn as a file, where
// an icon with no name left a blank.
export const markOf = (item: Item): IconName => MARK[item.type] ?? 'pdf'

// The web's cards (apps/web/components/CardBody.tsx): led by the picture when
// that is what was saved, by the headline otherwise.
//
// `onPick`: held down, it is picked, and from then on (`picked` is no longer
// undefined) a tap picks as well, or lets go.
export const Card = memo(function Card({
  item,
  list,
  picked,
  onPick,
}: {
  item: Item
  list: string
  picked?: boolean
  onPick?: (id: string) => void
}) {
  const c = useColors()
  const source = sourceLabel(item)
  return (
    <Pressable
      onPress={() => {
        if (picked === undefined) return router.push({ pathname: '/item/[id]', params: { id: item.id, list } })
        haptics.select()
        onPick?.(item.id)
      }}
      // There for as long as the finger is: taken away once the card was picked, the
      // finger lifting was a tap, which let go of it again.
      onLongPress={
        onPick &&
        (() => {
          if (picked) return
          haptics.mark()
          onPick(item.id)
        })
      }
      accessibilityState={picked === undefined ? undefined : { selected: picked }}
      accessibilityActions={onPick ? [{ name: 'longpress', label: picked ? 'Unselect' : 'Select' }] : undefined}
      onAccessibilityAction={() => onPick?.(item.id)}
      accessibilityRole="button"
      accessibilityLabel={`${item.title || source}, ${source}`}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: c.raise, borderColor: c.line2, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      {isAwaitingContent(item) ? <Loading /> : isMediaFirst(item) ? <Media item={item} /> : <Headline item={item} />}
      {picked === undefined ? null : <Tick on={picked} />}
    </Pressable>
  )
})

// Over the whole card, and not a change of its size: the wall must not move.
function Tick({ on }: { on: boolean }) {
  const c = useColors()
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { borderRadius: radius.tile, borderWidth: 2, borderColor: on ? c.ink : 'transparent' },
      ]}
    >
      <View
        style={[
          styles.tick,
          on
            ? { backgroundColor: c.accent, borderColor: c.onAccent }
            : { backgroundColor: c.raise, borderColor: c.mute },
        ]}
      >
        {on ? <Icon name="check" size={13} color={c.onAccent} /> : null}
      </View>
    </View>
  )
}

function Loading() {
  return (
    <>
      <Skeleton height={170} style={{ borderRadius: 0 }} />
      <View style={styles.caption}>
        <Skeleton height={11} />
        <Skeleton height={11} width="60%" />
      </View>
    </>
  )
}

function Media({ item }: { item: Item }) {
  const c = useColors()
  const picture = item.thumb ?? (item.type === 'image' ? item.file : null)
  return (
    <>
      {picture ? (
        <Picture path={picture} ratio={item.thumbRatio} />
      ) : (
        <View style={[styles.blank, { backgroundColor: c.panel }]}>
          <Icon name={markOf(item)} size={26} color={c.mute} />
        </View>
      )}
      {item.type === 'video' && picture ? (
        <View style={styles.play}>
          <Icon name="play" size={11} color="#fff" />
        </View>
      ) : null}
      {/* A saved picture is all picture. */}
      {item.type === 'image' ? null : (
        <View style={styles.caption}>
          <Text variant="ui" numberOfLines={3}>
            {item.title}
          </Text>
          <Text variant="meta" tone="mute" numberOfLines={1}>
            {sourceLabel(item)}
          </Text>
          <FoundLine item={item} />
        </View>
      )}
    </>
  )
}

// "7 places": what the save names, counted.
function FoundLine({ item }: { item: Item }) {
  const line = findsLine(item.found)
  return line ? (
    <Text variant="meta" tone="dim" numberOfLines={1}>
      {line}
    </Text>
  ) : null
}

function Headline({ item }: { item: Item }) {
  const c = useColors()
  const source = sourceLabel(item)
  const title = item.title || source
  // A note's title is its own first line, so only what follows it is shown.
  const note = item.type === 'note' ? plainText(item.note) : ''
  const rest = (note.startsWith(title) ? note.slice(title.length) : note).trim()
  return (
    <>
      <View style={styles.headline}>
        <Icon name={markOf(item)} size={18} color={c.mute} />
        <View style={{ gap: 6 }}>
          <Text variant="titleSm" numberOfLines={6}>
            {title}
          </Text>
          {rest ? (
            <Text variant="ui" tone="mute" numberOfLines={5}>
              {rest}
            </Text>
          ) : null}
          <Text variant="meta" tone="mute" numberOfLines={1}>
            {source}
          </Text>
          <FoundLine item={item} />
        </View>
      </View>
      {item.thumb ? <Picture path={item.thumb} ratio={item.thumbRatio} /> : null}
    </>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.tile, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  caption: { padding: 12, gap: 5 },
  blank: { height: 150, alignItems: 'center', justifyContent: 'center' },
  play: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  headline: { padding: 14, gap: 26 },
  tick: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
