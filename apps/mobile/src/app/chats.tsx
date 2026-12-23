import { FlatList } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useChats } from '../lib/data'
import { PAGE } from '../theme'
import { ChatRow } from '../ui/ChatRow'
import { Bar } from '../ui/Header'

export default function Chats() {
  const insets = useSafeAreaInsets()
  const chats = useChats()
  return (
    <>
      <Bar title="Chats" />
      <FlatList
        data={chats.data?.pages.flatMap(p => p.chats) ?? []}
        keyExtractor={c => c.id}
        renderItem={({ item, index }) => <ChatRow chat={item} first={index === 0} />}
        contentContainerStyle={{ paddingHorizontal: PAGE, paddingBottom: insets.bottom + 24 }}
        onEndReached={() => {
          if (chats.hasNextPage && !chats.isFetching) chats.fetchNextPage()
        }}
      />
    </>
  )
}
