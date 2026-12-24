import { useQueryClient } from '@tanstack/react-query'
import { useFocusEffect } from 'expo-router'
import { useIsFocused } from 'expo-router/react-navigation'
import { useCallback, useRef, useState } from 'react'
import { Image, Linking, Pressable, ScrollView, type TextInput } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { appFetch, PHONE, useAccount } from '../lib/account'
import { abandon, connect, connectWithCode, takeUp, type Connection } from '../lib/connect'
import { forgetLibrary } from '../lib/forget'
import type { ConnectCode } from '../lib/phoneCode'
import { useDark } from '../theme'
import { Button, Field } from '../ui/controls'
import { KeyboardAvoider } from '../ui/KeyboardAvoider'
import { Scanner, WHERE } from '../ui/Scanner'
import { Text } from '../ui/Text'

export default function Connect() {
  const insets = useSafeAreaInsets()
  const dark = useDark()
  const client = useQueryClient()
  const { reason, signIn } = useAccount()
  const [server, setServer] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [typing, setTyping] = useState(false)
  const [scanning, setScanning] = useState(false)
  // A link opened over this screen asks before it connects: the camera must not
  // be behind it, connecting to whatever it sees.
  const focused = useIsFocused()
  const [busy, setBusy] = useState(false)
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const ready = !!server.trim() && !!email.trim() && !!password

  // Left for a link opened over it, this screen gives up what it was doing, and
  // is ready again when it is back. Not reset on the way out: that was lost, and
  // the button span for good.
  useFocusEffect(
    useCallback(() => {
      setBusy(false)
      return abandon
    }, []),
  )
  const run = async (swap: () => Promise<Connection>) => {
    setBusy(true)
    setError('')
    const problem = await takeUp(swap, appFetch, { signIn, forget: () => forgetLibrary(client) })
    if (problem === null) return
    setError(problem)
    setBusy(false)
  }
  const submit = () => {
    if (ready && !busy) run(() => connect({ server, email: email.trim(), password }, appFetch, PHONE))
  }
  const scan = () => {
    setError('')
    setScanning(true)
  }
  const onScan = (link: ConnectCode) => {
    setScanning(false)
    run(() => connectWithCode(link, appFetch, PHONE))
  }
  const onProblem = (message: string) => {
    setScanning(false)
    setTyping(true)
    setError(message)
  }

  if (scanning && focused) return <Scanner onScan={onScan} onClose={() => setScanning(false)} onProblem={onProblem} />

  return (
    <KeyboardAvoider>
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
        keyboardShouldPersistTaps="handled"
      >
        <Image
          source={dark ? require('../../assets/splash-dark.png') : require('../../assets/splash-light.png')}
          accessibilityLabel="Kothai"
          style={{ width: 150, height: 70, marginBottom: 20 }}
          resizeMode="cover"
        />
        <Text variant="display" accessibilityRole="header">
          Connect to your server
        </Text>
        {reason ? <Text tone="mute">{reason}</Text> : null}
        <Text tone="mute" style={{ marginBottom: 12 }}>
          {typing ? 'The address you open Kothai at, and the email and password you sign in with there' : WHERE}
        </Text>
        {typing ? (
          <>
            <Field
              value={server}
              onChangeText={setServer}
              placeholder="kothai.example.com"
              accessibilityLabel="Server address"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              textContentType="URL"
              returnKeyType="next"
              onSubmitEditing={() => emailRef.current?.focus()}
            />
            <Field
              ref={emailRef}
              value={email}
              onChangeText={setEmail}
              placeholder="Email"
              accessibilityLabel="Email"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="username"
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
            <Field
              ref={passwordRef}
              value={password}
              onChangeText={setPassword}
              placeholder="Password"
              accessibilityLabel="Password"
              secureTextEntry
              autoComplete="current-password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={submit}
            />
          </>
        ) : null}
        {error ? (
          <Text tone="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
        {typing ? (
          <>
            <Button label="Connect" disabled={!ready} busy={busy} onPress={submit} style={{ marginTop: 8 }} />
            <Button tone="line" icon="scan" label="Scan QR code" disabled={busy} onPress={scan} />
          </>
        ) : (
          <>
            <Button icon="scan" label="Scan QR code" busy={busy} onPress={scan} />
            <Button
              tone="line"
              label="Type it in instead"
              disabled={busy}
              onPress={() => {
                setError('')
                setTyping(true)
              }}
            />
          </>
        )}
        {/* Settings has this too, but the stores want it readable before anyone connects. */}
        <Pressable
          onPress={() => Linking.openURL('https://getkothai.com/privacy')}
          accessibilityRole="link"
          style={{ minHeight: 44, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 16 }}
        >
          <Text variant="meta" tone="mute">
            Privacy
          </Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoider>
  )
}
