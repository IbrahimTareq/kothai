import { useQueryClient } from '@tanstack/react-query'
import Constants from 'expo-constants'
import { router, useFocusEffect } from 'expo-router'
import { useIsFocused } from 'expo-router/react-navigation'
import { useCallback, useState } from 'react'
import { Linking, ScrollView, View } from 'react-native'
import { adopt, drain, elsewhere, pending, recent, type Outcome } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { setTheme, theme, THEMES, type Theme } from '../../lib/appearance'
import { useStanding, useTrash } from '../../lib/data'
import { forgetLibrary } from '../../lib/forget'
import { hostOf } from '../../lib/source'
import { aiLine, backupsLine, readingCost, saves } from '../../lib/standing'
import { PAGE, useColors } from '../../theme'
import { useConfirm } from '../../ui/Confirm'
import { Chip, Row } from '../../ui/controls'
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
  const looking = useIsFocused()
  const { data: trash } = useTrash(looking)
  const { settings, jobs, backups, start } = useStanding(looking)
  if (!at) return null
  const ai = settings && aiLine(settings, jobs)
  const out = <Icon name="open" size={16} color={c.mute} />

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
          <Row
            first
            label="Trash"
            detail={trash && (trash.length ? saves(trash.length) : 'Empty')}
            trailing={<Icon name="forward" size={16} color={c.mute} />}
            onPress={() => router.push('/trash')}
          />
          <Row
            label="AI"
            detail={ai?.text}
            trailing={ai?.offer ? undefined : out}
            onPress={
              ai?.offer === 'retry'
                ? () => start.mutate('retry')
                : (ai?.offer === 'read' || ai?.offer === 'old') && jobs
                  ? () => {
                      const what = ai.offer === 'old' ? 'old' : 'read'
                      confirm({
                        title: what === 'old' ? 'Check your older saves?' : 'Read them now?',
                        body: readingCost(jobs, what === 'old'),
                        confirm: what === 'old' ? 'Check them' : 'Read them',
                        onConfirm: () => start.mutate(what),
                      })
                    }
                  : () => Linking.openURL(`${at.server}/settings/ai`)
            }
          />
          <Row
            label="Backups"
            detail={backups && backupsLine(backups)}
            trailing={out}
            onPress={() => Linking.openURL(`${at.server}/settings/backups`)}
          />
        </View>
        <View>
          <Row first label="Theme" trailing={<ThemeChoice />} />
          {waiting ? (
            <Row
              label="Waiting to send"
              detail={sending ? 'Sending…' : `${waiting} saved on this phone. Tap to try now`}
              onPress={sending ? undefined : send}
            />
          ) : null}
          {held.length ? (
            <Row
              label={`${held.length} saved for ${[...new Set(held.map(hostOf))].join(', ')}`}
              detail="Kept until you connect there again. Tap to send here instead"
              onPress={() =>
                confirm({
                  title: `Send ${held.length} to ${hostOf(at.server)}?`,
                  body: `Do this if it is the same Kothai instance at a new address. Otherwise they join this library.`,
                  confirm: 'Send here',
                  onConfirm: async () => {
                    await adopt()
                    await send()
                  },
                })
              }
            />
          ) : null}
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
            label={hostOf(at.server)}
            detail="Imports, keys and the rest of Settings"
            trailing={out}
            onPress={() => Linking.openURL(at.server)}
          />
          <Row label="Privacy" trailing={out} onPress={() => Linking.openURL('https://getkothai.com/privacy')} />
          <Row
            danger
            label="Disconnect"
            detail={`Connected as ${at.keyName}`}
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

const THEME_NAMES: Record<Theme, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' }

function ThemeChoice() {
  const [now, setNow] = useState(theme)
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {THEMES.map(t => (
        <Chip
          key={t}
          label={THEME_NAMES[t]}
          on={t === now}
          onPress={() => {
            setTheme(t)
            setNow(t)
          }}
        />
      ))}
    </View>
  )
}
