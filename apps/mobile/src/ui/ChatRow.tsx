import type { ChatSummary } from '@kothai/api'
import { router } from 'expo-router'
import { when } from '../lib/when'
import { Row } from './controls'
import { Text } from './Text'

export function ChatRow({ chat, first }: { chat: ChatSummary; first?: boolean }) {
  return (
    <Row
      first={first}
      label={chat.title}
      detail={chat.item?.title}
      trailing={
        <Text variant="label" tone="mute">
          {when(chat.updatedAt)}
        </Text>
      }
      onPress={() => router.push({ pathname: '/chat/[id]', params: { id: chat.id } })}
    />
  )
}
