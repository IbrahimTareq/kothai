// The chats a save has had about itself, on its own page. A new one is opened
// with the pill at its foot; both are the chat screen, kept to this save.
import { View } from 'react-native'
import { useChats } from '../lib/data'
import { ChatRow } from './ChatRow'
import { Fold } from './Fold'

export function AskItem({ id }: { id: string }) {
  const chats = useChats(id).data?.pages[0].chats ?? []
  if (!chats.length) return null
  return (
    <Fold title="Chats about this" detail={String(chats.length)}>
      <View>
        {chats.map((c, i) => (
          // Without saying which save again.
          <ChatRow key={c.id} chat={{ ...c, item: null }} first={i === 0} />
        ))}
      </View>
    </Fold>
  )
}
