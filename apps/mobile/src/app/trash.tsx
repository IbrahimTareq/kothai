// What was deleted in the last thirty days, to put back or be rid of.
import type { TrashedItem } from '@kothai/api'
import { FlatList, Pressable, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTrash } from '../lib/data'
import { sourceLabel } from '../lib/source'
import { daysLeft } from '../lib/standing'
import { PAGE, radius } from '../theme'
import { useConfirm } from '../ui/Confirm'
import { Message } from '../ui/controls'
import { Bar } from '../ui/Header'
import { Picture } from '../ui/Picture'
import { Text } from '../ui/Text'

export default function Trash() {
  const insets = useSafeAreaInsets()
  const confirm = useConfirm()
  const { data, error, refetch, restore, empty } = useTrash()
  const busy = restore.isPending || empty.isPending
  const ask = (items: TrashedItem[]) =>
    confirm({
      title: 'Empty the trash?',
      body: `${items.length === 1 ? 'The save in it is' : `All ${items.length.toLocaleString('en')} saves in it are`} deleted for good. This cannot be undone.`,
      confirm: 'Empty trash',
      // The first is the newest: one deleted elsewhere since is not in this list, and stays.
      onConfirm: () => empty.mutate(items[0].deletedAt),
    })
  return (
    <>
      <Bar title="Trash">
        {data?.length ? <Word inBar label="Empty" busy={busy} onPress={() => ask(data)} /> : null}
      </Bar>
      {data ? (
        <FlatList
          data={data}
          keyExtractor={i => i.id}
          renderItem={({ item }) => <Trashed item={item} busy={busy} onRestore={() => restore.mutate(item.id)} />}
          ListEmptyComponent={<Message title="Nothing in the trash" body="What you delete waits here for 30 days." />}
          contentContainerStyle={{ paddingHorizontal: PAGE, paddingTop: 8, paddingBottom: insets.bottom + 24 }}
        />
      ) : error ? (
        <Message
          title="Couldn't load the trash"
          body={error.message}
          action={{ label: 'Try again', onPress: () => refetch() }}
        />
      ) : null}
    </>
  )
}

function Trashed({ item, busy, onRestore }: { item: TrashedItem; busy: boolean; onRestore: () => void }) {
  const name = item.title || sourceLabel(item)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 }}>
      <Picture
        path={item.thumb ?? (item.type === 'image' ? item.file : null)}
        ratio={1}
        style={{ width: 48, borderRadius: radius.tile }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="ui" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="meta" tone="mute">
          {daysLeft(item.daysLeft)}
        </Text>
      </View>
      <Word label="Restore" about={`Restore ${name}`} busy={busy} onPress={onRestore} />
    </View>
  )
}

function Word({
  label,
  about,
  inBar,
  busy,
  onPress,
}: {
  label: string
  about?: string
  inBar?: boolean
  busy: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={about ?? label}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingLeft: 12,
        paddingRight: inBar ? 12 : 0,
        opacity: busy || pressed ? 0.5 : 1,
      })}
    >
      <Text variant="ui" tone="dim">
        {label}
      </Text>
    </Pressable>
  )
}
