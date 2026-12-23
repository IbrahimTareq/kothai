import { useRef, useState } from 'react'
import { Image, Platform, ScrollView, type TextInput } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { appFetch, useAccount } from '../lib/account'
import { connect } from '../lib/connect'
import { useDark } from '../theme'
import { Button, Field } from '../ui/controls'
import { KeyboardAvoider } from '../ui/KeyboardAvoider'
import { Text } from '../ui/Text'

export default function Connect() {
  const insets = useSafeAreaInsets()
  const dark = useDark()
  const { reason, signIn } = useAccount()
  const [server, setServer] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const emailRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const ready = !!server.trim() && !!email.trim() && !!password

  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    try {
      const got = await connect(
        { server, email: email.trim(), password },
        appFetch,
        Platform.OS === 'ios' ? 'iPhone' : 'Android phone',
      )
      if (got.ok) await signIn(got)
      else setError(got.message)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
    }
    setBusy(false)
  }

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
        <Text tone="mute" style={{ marginBottom: 12 }}>
          {reason || 'The address you open Kothai at, and the email and password you sign in with there'}
        </Text>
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
        {error ? (
          <Text tone="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
        <Button label="Connect" disabled={!ready} busy={busy} onPress={submit} style={{ marginTop: 8 }} />
      </ScrollView>
    </KeyboardAvoider>
  )
}
