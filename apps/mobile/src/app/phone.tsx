import { useQueryClient } from '@tanstack/react-query'
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router'
import { CommonActions } from 'expo-router/react-navigation'
import { useCallback, useState } from 'react'
import { ScrollView } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { appFetch, PHONE, useAccount } from '../lib/account'
import { moveTo } from '../lib/connect'
import { forgetLibrary } from '../lib/forget'
import { fullHost, linkStep, readLink, type ConnectCode } from '../lib/phoneCode'
import { Button } from '../ui/controls'
import { Text } from '../ui/Text'

// kothai://phone, which a server's /connect page links to. Any web page can open
// one, so nothing is asked of its server until the person says yes to its name.
export default function Phone() {
  const link = readLink(useLocalSearchParams<{ server?: string; code?: string }>())
  // Another link opened over this one is a new question.
  return <Question key={link ? `${link.server}#${link.code}` : ''} link={link} />
}

function Question({ link }: { link: ConnectCode | null }) {
  const insets = useSafeAreaInsets()
  const client = useQueryClient()
  const navigation = useNavigation()
  const { at, api, signIn } = useAccount()
  // Where the phone was when the button was tapped: `at` is the new server
  // before the old library is forgotten, and leaving then would show it.
  const [moving, setMoving] = useState<{ from: typeof at } | null>(null)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const from = moving ? moving.from : at
  const step = linkStep(from ?? null, link)

  const over = done || step === 'library'
  useFocusEffect(
    useCallback(() => {
      if (over) router.dismissTo('/')
    }, [over]),
  )
  if (over) return null

  const move = async (to: ConnectCode) => {
    setMoving({ from: at })
    setError('')
    // An open screen keeps showing what it last read after the cache is
    // cleared, so the old library's go now, and back cannot return to them.
    const state = navigation.getState()
    if (state) navigation.dispatch(CommonActions.reset({ ...state, index: 0, routes: state.routes.slice(-1) }))
    const problem = await moveTo(to, appFetch, PHONE, {
      signIn,
      forget: () => forgetLibrary(client),
      // This render's `api`, so still the old server with the old key.
      removeOldKey: async () => at && api.removeKey(at.keyId),
    }).catch(() => 'Something went wrong')
    if (!problem) return setDone(true)
    setError(problem)
    setMoving(null)
  }

  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'center',
        paddingHorizontal: 24,
        paddingTop: insets.top + 24,
        paddingBottom: insets.bottom + 24,
        gap: 12,
        width: '100%',
        maxWidth: 480,
        alignSelf: 'center',
      }}
    >
      {/* Never cut short: the end of a long name is what says whose it is. */}
      <Text variant="title" accessibilityRole="header" style={{ marginBottom: 12 }}>
        {!link
          ? "That isn't a Kothai code"
          : from
            ? `This phone is connected to ${fullHost(from.server)}. Switch to ${fullHost(link.server)}?`
            : `Connect to ${fullHost(link.server)}?`}
      </Text>
      {error ? (
        <Text tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      {link ? <Button label={from ? 'Switch' : 'Connect'} busy={!!moving} onPress={() => move(link)} /> : null}
      <Button tone="line" label={link ? 'Cancel' : 'Close'} disabled={!!moving} onPress={() => router.dismissTo('/')} />
    </ScrollView>
  )
}
