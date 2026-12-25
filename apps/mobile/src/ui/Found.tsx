// What a save names: places that open in Google Maps, recipes that unfold, films,
// books and products. Each has a × rather than a swipe, which on this screen
// turns to the save beside it (ui/Pager.tsx).
import type { Found } from '@kothai/api'
import { aboutFind, findsByKind, mapsUrl } from '@kothai/api/found'
import { useState } from 'react'
import { Linking, Pressable, View } from 'react-native'
import { useColors } from '../theme'
import { IconButton } from './controls'
import { useNotice } from './Notice'
import { Section } from './Reading'
import { Text } from './Text'

export function FoundLists({ finds, onRemove }: { finds?: Found[]; onRemove?: (find: Found) => void }) {
  const c = useColors()
  return findsByKind(finds).map(g => (
    <Section key={g.kind} title={g.title}>
      {g.finds.map(f => (
        // A recipe's stays by its name when it unfolds.
        <View
          key={f.id}
          style={{ flexDirection: 'row', alignItems: f.kind === 'recipe' ? 'flex-start' : 'center', gap: 8 }}
        >
          <View style={{ flex: 1 }}>{f.kind === 'recipe' ? <Recipe find={f} /> : <Line find={f} />}</View>
          {onRemove ? (
            <IconButton icon="close" size={14} color={c.mute} label={`Remove ${f.name}`} onPress={() => onRemove(f)} />
          ) : null}
        </View>
      ))}
    </Section>
  ))
}

function Line({ find }: { find: Found }) {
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
    </>
  )
  if (find.kind !== 'place') return <View style={{ gap: 2, paddingVertical: 10 }}>{words}</View>
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${[find.name, about].filter(Boolean).join(', ')}. Open in Google Maps`}
      onPress={() => Linking.openURL(mapsUrl(find)).catch(() => say('Nothing on this phone opens that link'))}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}
    >
      <View style={{ flex: 1, gap: 2 }}>{words}</View>
      <Text variant="meta" tone="dim">
        Maps ↗
      </Text>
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
