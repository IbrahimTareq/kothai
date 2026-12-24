import { useQueryClient } from '@tanstack/react-query'
import Constants from 'expo-constants'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Linking, ScrollView, View } from 'react-native'
import { adopt, drain, elsewhere, pending, recent, type Outcome } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { forgetLibrary } from '../../lib/forget'
import { hostOf } from '../../lib/source'
import { PAGE, useColors } from '../../theme'
import { useConfirm } from '../../ui/Confirm'
import { Row } from '../../ui/controls'
import { Title } from '../../ui/Header'
import { Icon } from '../../ui/Icon'
import { useNotice } from '../../ui/Notice'
import { useTabBarSpace } from '../../ui/TabBar'
import { Text } from '../../ui/Text'

export default function Settings() {
  const c = useColors()
  const bottom = useTabBarSpace()
  const { at, api, leave } = useAccount()
  const client = useQueryClient()
  const confirm = useConfirm()
  const say = useNotice()
  const [waiting, setWaiting] = useState(0)
  const [held, setHeld] = useState<string[]>([])
  const [refused, setRefused] = useState<Outcome[]>([])
  const [sending, setSending] = useState(false)

  const look = useCallback(async () => {
    setWaiting(await pending())
    setHeld(await elsewhere())
    setRefused((await recent()).filter(o => o.kind === 'refused'))
  }, [])
  useFocusEffect(
    useCallback(() => {
      look()
    }, [look]),
  )
  if (!at) return null

  const send = async () => {
    setSending(true)
    const last = (await drain()).at(-1)
    await look()
    setSending(false)
    if (last?.kind === 'unreachable') say("Can't reach your server yet")
    // The app's own next request finds the key gone too, and asks to connect.
    else if (last?.kind === 'signedOut') client.invalidateQueries()
    else client.invalidateQueries({ queryKey: ['items'] })
  }

  const disconnect = async () => {
    // Offline it still disconnects: someone handing their phone over cannot
    // wait for a server.
    const removed = await api.removeKey(at.keyId).then(
      () => true,
      () => false,
    )
    await forgetLibrary(client)
    await leave(
      removed
        ? ''
        : `Disconnected, but your server could not be told. Remove “${at.keyName}” there in Settings → Phone & keys`,
    )
  }

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 32 + bottom }} showsVerticalScrollIndicator={false}>
      <Title>Settings</Title>
      <View style={{ paddingHorizontal: PAGE, gap: 28 }}>
        <View>
          <Row first label={hostOf(at.server)} detail={`Connected as ${at.keyName}`} />
          <Row
            label="Kothai on the web"
            detail="AI, imports, backups and canvases"
            trailing={<Icon name="open" size={16} color={c.mute} />}
            onPress={() => Linking.openURL(at.server)}
          />
          <Row
            label="Waiting to send"
            detail={
              waiting
                ? sending
                  ? 'Sending…'
                  : `${waiting} saved on this phone. Tap to try now`
                : 'Everything has been sent'
            }
            onPress={waiting && !sending ? send : undefined}
          />
          {held.length ? (
            <Row
              label={`${held.length} saved for ${[...new Set(held.map(hostOf))].join(', ')}`}
              detail="Kept until you connect there again. Tap to send here instead"
              onPress={() =>
                confirm({
                  title: `Send ${held.length} to ${hostOf(at.server)}?`,
                  body: `Do this if it is the same Kothai at a new address. Otherwise they join this library.`,
                  confirm: 'Send here',
                  onConfirm: async () => {
                    await adopt()
                    await send()
                  },
                })
              }
            />
          ) : null}
          <Row
            label="Privacy"
            trailing={<Icon name="open" size={16} color={c.mute} />}
            onPress={() => Linking.openURL('https://getkothai.com/privacy')}
          />
        </View>
        {refused.length ? (
          <View style={{ gap: 6 }}>
            <Text variant="meta" tone="mute">
              Not saved lately
            </Text>
            {refused.map((o, i) => (
              <Text key={i} variant="ui">
                {o.kind === 'refused' ? o.message : ''}
              </Text>
            ))}
          </View>
        ) : null}
        <View>
          <Row
            first
            danger
            label="Disconnect"
            onPress={() =>
              confirm({
                title: 'Disconnect this phone?',
                body: waiting
                  ? `Your library stays on your server. ${waiting} not sent yet will wait here until you connect to it again.`
                  : 'Your library stays on your server.',
                confirm: 'Disconnect',
                onConfirm: disconnect,
              })
            }
          />
        </View>
        <Text variant="label" tone="mute">
          Kothai {Constants.expoConfig?.version}
        </Text>
      </View>
    </ScrollView>
  )
}
