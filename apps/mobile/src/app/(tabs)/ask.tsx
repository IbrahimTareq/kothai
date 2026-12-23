import { router } from 'expo-router'
import { Keyboard, ScrollView, View } from 'react-native'
import { useChats } from '../../lib/data'
import { PAGE } from '../../theme'
import { ChatRow } from '../../ui/ChatRow'
import { Composer } from '../../ui/Composer'
import { Title } from '../../ui/Header'
import { KeyboardAvoider } from '../../ui/KeyboardAvoider'
import { Row } from '../../ui/controls'
import { useTabBarSpace } from '../../ui/TabBar'
import { Text } from '../../ui/Text'
import { useKeyboardHeight } from '../../ui/useKeyboardHeight'

const RECENT = 6

export default function Ask() {
  const bottom = useTabBarSpace()
  const keyboard = useKeyboardHeight()
  const chats = useChats()
  const list = chats.data?.pages.flatMap(p => p.chats) ?? []
  return (
    <KeyboardAvoider>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <Title>Ask</Title>
        <View style={{ paddingHorizontal: PAGE }}>
          <Text variant="reading" tone="mute">
            Ask about anything you have saved. Answers come with the saves they are from.
          </Text>
          {list.length ? (
            <View style={{ marginTop: 28 }}>
              {list.slice(0, RECENT).map((c, i) => (
                <ChatRow key={c.id} chat={c} first={i === 0} />
              ))}
              {(chats.data?.pages[0].total ?? 0) > RECENT ? (
                <Row label="All chats" onPress={() => router.push('/chats')} />
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>
      <Composer
        // The keyboard covers the bar.
        bottom={keyboard ? 0 : bottom}
        onSend={q => {
          // Left focused, iPhone brought the keyboard back up on the way back.
          Keyboard.dismiss()
          router.push({ pathname: '/chat/[id]', params: { id: 'new', q } })
        }}
      />
    </KeyboardAvoider>
  )
}
