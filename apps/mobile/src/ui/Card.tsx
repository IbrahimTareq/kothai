import type { Item } from '@kothai/api'
import { findsLine } from '@kothai/api/found'
import { router } from 'expo-router'
import { memo } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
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
export const Card = memo(function Card({ item, list }: { item: Item; list: string }) {
  const c = useColors()
  const source = sourceLabel(item)
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/item/[id]', params: { id: item.id, list } })}
      accessibilityRole="button"
      accessibilityLabel={`${item.title || source}, ${source}`}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: c.raise, borderColor: c.line2, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      {isAwaitingContent(item) ? <Loading /> : isMediaFirst(item) ? <Media item={item} /> : <Headline item={item} />}
    </Pressable>
  )
})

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
})
