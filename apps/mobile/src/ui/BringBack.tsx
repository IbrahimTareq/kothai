// "Worth another look": up to three old saves, each with the recent one it is like.
import { whyNow } from '@kothai/api/bring-back'
import { router } from 'expo-router'
import { Pressable, View } from 'react-native'
import { useBringBack } from '../lib/useBringBack'
import { sourceLabel } from '../lib/source'
import { PAGE, radius, useColors } from '../theme'
import { MARK } from './Card'
import { FadeScrollRow } from './FadeScrollRow'
import { Icon } from './Icon'
import { Picture } from './Picture'
import { Text } from './Text'

const SIDE = 64

export function BringBack({ loaded }: { loaded: boolean }) {
  const c = useColors()
  const { picks, hide } = useBringBack(loaded)
  if (!picks.length) return null
  return (
    <View style={{ paddingBottom: 24 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: PAGE, paddingBottom: 4 }}>
        <Text variant="titleSm" accessibilityRole="header" style={{ flex: 1 }}>
          Worth another look
        </Text>
        <Pressable accessibilityRole="button" onPress={hide} hitSlop={8} style={{ paddingVertical: 10 }}>
          <Text variant="meta" tone="mute">
            Hide
          </Text>
        </Pressable>
      </View>
      <FadeScrollRow
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 18, paddingHorizontal: PAGE }}
      >
        {picks.map(pick => {
          const { item } = pick
          const title = item.title || sourceLabel(item)
          const why = whyNow(pick)
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${title}. ${why}`}
              // No `list`: the saves beside it on the board are not these.
              onPress={() => router.push({ pathname: '/item/[id]', params: { id: item.id } })}
              style={({ pressed }) => ({
                width: 260,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              {item.thumb ? (
                <Picture path={item.thumb} ratio={1} style={{ width: SIDE, borderRadius: radius.tile }} />
              ) : (
                <View
                  style={{
                    width: SIDE,
                    height: SIDE,
                    borderRadius: radius.tile,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: c.panel,
                  }}
                >
                  <Icon name={MARK[item.type]} size={20} color={c.mute} />
                </View>
              )}
              <View style={{ flex: 1, gap: 3 }}>
                <Text variant="ui" numberOfLines={2}>
                  {title}
                </Text>
                {/* Three lines: the date ends it, and two cut that off. */}
                <Text variant="meta" tone="mute" numberOfLines={3}>
                  {why}
                </Text>
              </View>
            </Pressable>
          )
        })}
      </FadeScrollRow>
    </View>
  )
}
