// What a save names: places that open in Google Maps, recipes that unfold, films,
// books and products. Each has a × rather than a swipe, which on this screen
// turns to the save beside it (ui/Pager.tsx).
import type { Found } from '@kothai/api'
import { aboutFind, findsByKind, linkOf, mapsUrl } from '@kothai/api/found'
import { useState } from 'react'
import { Linking, Pressable, View } from 'react-native'
import { radius, useColors } from '../theme'
import { IconButton } from './controls'
import { Fold } from './Fold'
import { Icon } from './Icon'
import { useNotice } from './Notice'
import { Picture } from './Picture'
import { Text } from './Text'

// More of one kind than this is a list to open, not to scroll past.
const MANY = 8

export function FoundLists({
  finds,
  folded,
  onRemove,
}: {
  finds?: Found[]
  folded: boolean // beside a transcript; on a reel they are what it was saved for
  onRemove?: (find: Found) => void
}) {
  const c = useColors()
  return findsByKind(finds)
    .map(g => ({ ...g, shut: folded || g.finds.length > MANY }))
    .map(g => (
      <Fold // Its transcript can come after its card, and only then is it folded.
        key={`${g.kind}${g.shut}`}
        title={g.title}
        detail={g.shut ? g.finds.map(f => f.name).join(', ') : undefined}
        open={!g.shut}
      >
        {g.finds.map(f => (
          // A recipe's stays by its name when it unfolds.
          <View
            key={f.id}
            style={{ flexDirection: 'row', alignItems: f.kind === 'recipe' ? 'flex-start' : 'center', gap: 8 }}
          >
            <View style={{ flex: 1 }}>
              {f.kind === 'recipe' ? <Recipe find={f} /> : <Line find={f} onRemove={onRemove} />}
            </View>
            {/* Links come by the dozen, and a column of × is all one saw. */}
            {onRemove && f.kind !== 'link' ? (
              <IconButton
                icon="close"
                size={14}
                color={c.mute}
                label={`Remove ${f.name}`}
                onPress={() => onRemove(f)}
              />
            ) : null}
          </View>
        ))}
      </Fold>
    ))
}

function Line({ find, onRemove }: { find: Found; onRemove?: (find: Found) => void }) {
  const c = useColors()
  const say = useNotice()
  const about = aboutFind(find)
  const words = (
    <>
      <Text variant="ui">{find.name}</Text>
      {about ? (
        <Text variant="meta" tone="mute">
          {about}
        </Text>
      ) : null}
      {find.details.plot ? (
        <Text variant="meta" tone="dim" numberOfLines={3}>
          {find.details.plot}
        </Text>
      ) : null}
    </>
  )
  if (find.kind !== 'place' && find.kind !== 'link' && find.kind !== 'film')
    return <View style={{ gap: 2, paddingVertical: 10 }}>{words}</View>
  const { url, host: at } = find.kind === 'place' ? { url: mapsUrl(find), host: 'Maps' } : linkOf(find)
  // Links come without a ×: held, one is removed.
  const link = find.kind === 'link'
  return (
    <Pressable
      onLongPress={link && onRemove ? () => onRemove(find) : undefined}
      accessibilityActions={link && onRemove ? [{ name: 'remove', label: 'Remove' }] : undefined}
      onAccessibilityAction={() => onRemove?.(find)}
      accessibilityRole="link"
      accessibilityLabel={`${[find.name, about].filter(Boolean).join(', ')}. ${at ? `Open ${at === 'Maps' ? 'in Google Maps' : at}` : 'Search the web'}`}
      onPress={() => Linking.openURL(url).catch(() => say('Nothing on this phone opens that link'))}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}
    >
      {find.details.poster ? (
        <Picture path={find.details.poster} ratio={2 / 3} style={{ width: 56, borderRadius: radius.tile }} />
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>{words}</View>
      {at ? (
        <Text variant="meta" tone="mute" numberOfLines={1} style={{ maxWidth: '40%' }}>
          {at}
        </Text>
      ) : null}
      <Icon name={at ? 'open' : 'search'} size={13} color={c.mute} />
    </Pressable>
  )
}

function Recipe({ find }: { find: Found }) {
  const [open, setOpen] = useState(false)
  const { ingredients = [], steps = [] } = find.details
  return (
    <View style={{ gap: 8, paddingVertical: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={{ flexDirection: 'row', gap: 12 }}
      >
        <Text variant="ui" style={{ flex: 1 }}>
          {find.name}
        </Text>
        <Text variant="meta" tone="dim">
          {open ? 'Hide' : 'Show'}
        </Text>
      </Pressable>
      {open
        ? [
            ...ingredients.map((x, i) => (
              <Text key={`i${i}`} tone="dim" selectable>
                {`•  ${x}`}
              </Text>
            )),
            ...steps.map((x, i) => (
              <Text key={`s${i}`} tone="dim" selectable>
                {`${i + 1}.  ${x}`}
              </Text>
            )),
            steps.length ? null : (
              <Text key="none" variant="meta" tone="mute">
                The post doesn't show the steps.
              </Text>
            ),
          ]
        : null}
    </View>
  )
}
