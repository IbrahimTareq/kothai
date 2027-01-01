import { useQueryClient } from '@tanstack/react-query'
import Constants from 'expo-constants'
import { router, useFocusEffect } from 'expo-router'
import { useIsFocused } from 'expo-router/react-navigation'
import { useCallback, useState } from 'react'
import { Linking, Pressable, ScrollView, View } from 'react-native'
import { adopt, drain, elsewhere, pending, recent, type Outcome } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { setTheme, theme, type Theme } from '../../lib/appearance'
import { useTrash } from '../../lib/data'
import { forgetLibrary } from '../../lib/forget'
import { fullHost } from '../../lib/phoneCode'
import { hostOf } from '../../lib/source'
import { useBackups, useIsOwner, useJobs, useKeys, useSettings } from '../../lib/settings'
import { aiLine, backupsLine, keysLine, saves } from '../../lib/standing'
import { PAGE, radius, useColors } from '../../theme'
import { useConfirm } from '../../ui/Confirm'
import { Choice, Row } from '../../ui/controls'
import { Title } from '../../ui/Header'
import { Icon } from '../../ui/Icon'
import { useNotice } from '../../ui/Notice'
import { More } from '../../ui/SettingsPage'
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
  const { data: trash } = useTrash(useIsFocused())
  // Each arrives by itself, and one that fails leaves its line blank: the page behind
  // it says what went wrong.
  const { data: settings } = useSettings()
  const { data: backups } = useBackups()
  const { data: keys } = useKeys()
  const jobs = useJobs()
  const owner = useIsOwner()
  if (!at) return null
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
        <View style={{ gap: 8 }}>
          <Instance server={at.server} keyName={at.keyName} />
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
          {owner ? (
            <Row
              first
              icon="spark"
              label="AI"
              detail={settings && aiLine(settings, jobs)}
              trailing={<More />}
              onPress={() => router.push('/settings/ai')}
            />
          ) : null}
          <Row
            first={!owner}
            icon="import"
            label="Import"
            trailing={<More />}
            onPress={() => router.push('/settings/import')}
          />
          {owner ? (
            <Row
              icon="disk"
              label="Backups & data"
              detail={backups && backupsLine(backups)}
              trailing={<More />}
              onPress={() => router.push('/settings/backups')}
            />
          ) : null}
          <Row
            icon="trash"
            label="Trash"
            detail={trash && (trash.length ? saves(trash.length) : 'Empty')}
            trailing={<More />}
            onPress={() => router.push('/trash')}
          />
          <Row
            icon="key"
            label="Phone & keys"
            detail={keys && keysLine(keys)}
            trailing={<More />}
            onPress={() => router.push('/settings/keys')}
          />
          <Row icon="theme" label="Theme" trailing={<ThemeChoice />} />
        </View>
        <Row
          first
          icon="privacy"
          label="Privacy"
          trailing={out}
          onPress={() => Linking.openURL('https://getkothai.com/privacy')}
        />
        <Row
          first
          danger
          icon="leave"
          label="Disconnect"
          detail="Your library stays on your server"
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
        <Text variant="label" tone="mute">
          Kothai {Constants.expoConfig?.version}
        </Text>
      </View>
    </ScrollView>
  )
}

const THEME_NAMES: Record<Theme, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' }

// The Kothai this phone is connected to, set apart from what can be changed in it.
function Instance({ server, keyName }: { server: string; keyName: string }) {
  const c = useColors()
  return (
    <Pressable
      onPress={() => Linking.openURL(server)}
      accessibilityRole="link"
      accessibilityLabel={`Connected to ${fullHost(server)} as ${keyName}. Opens it in the browser`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        padding: 16,
        borderRadius: radius.card,
        borderWidth: 1,
        borderColor: c.line,
        backgroundColor: c.raise,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: radius.card,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: c.panel,
        }}
      >
        <Icon name="server" size={20} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="meta" tone="mute">
          Connected to
        </Text>
        <Text variant="titleSm" numberOfLines={1} ellipsizeMode="middle">
          {fullHost(server)}
        </Text>
        <Text variant="meta" tone="mute" numberOfLines={1}>
          {keyName}
        </Text>
      </View>
      <Icon name="open" size={16} color={c.mute} />
    </Pressable>
  )
}

function ThemeChoice() {
  const [now, setNow] = useState(theme)
  return (
    <Choice
      value={now}
      options={THEME_NAMES}
      onChange={t => {
        setTheme(t)
        setNow(t)
      }}
    />
  )
}
