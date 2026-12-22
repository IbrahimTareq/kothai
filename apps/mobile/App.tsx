import { fetch } from 'expo/fetch'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { AppState, Button, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { connect } from './connect.ts'
import * as share from './modules/kothai-share'
import type { Outcome } from './modules/kothai-share'

type Account = { server: string; keyName: string }

export default function App() {
  // undefined while the keychain is read, so Connect does not flash first.
  const [account, setAccount] = useState<Account | null>()
  const [notice, setNotice] = useState('')

  useEffect(() => {
    share.connected().then(setAccount)
  }, [])

  async function disconnect(keyName: string) {
    await share.clearCredentials()
    // The phone only forgets the key: a save key cannot remove itself
    // (apps/server/router.ts), so the server still holds it until removed there.
    setNotice(`Remove "${keyName}" in Kothai's Settings → Keys to revoke it`)
    setAccount(null)
  }

  if (account === undefined) return null
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
    >
      <StatusBar style="dark" />
      {account ? (
        <Home account={account} onDisconnect={() => disconnect(account.keyName)} />
      ) : (
        <Connect notice={notice} onConnected={setAccount} />
      )}
    </ScrollView>
  )
}

function Connect({ notice, onConnected }: { notice: string; onConnected: (a: Account) => void }) {
  const [server, setServer] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setBusy(true)
    setError('')
    // expo/fetch, not React Native's: RN's rejects every failure as "Network
    // request failed", which hides the App Transport Security error (-1022)
    // that connect() turns into "iOS needs an https address".
    try {
      const result = await connect({ server, email, password }, fetch as typeof globalThis.fetch)
      if (!result.ok) return setError(result.message)
      await share.setCredentials(result)
      onConnected({ server: result.server, keyName: result.keyName })
    } catch (e) {
      // A keychain write that failed, or a fault connect() does not expect:
      // without this the button stayed on "Connecting…" with nothing said.
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={styles.stack}>
      <Text style={styles.title}>Connect to Kothai</Text>
      {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      <TextInput
        style={styles.field}
        placeholder="Server address"
        value={server}
        onChangeText={setServer}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        textContentType="URL"
      />
      <TextInput
        style={styles.field}
        placeholder="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="username"
      />
      <TextInput
        style={styles.field}
        placeholder="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        textContentType="password"
        onSubmitEditing={submit}
      />
      <Button title={busy ? 'Connecting…' : 'Connect'} onPress={submit} disabled={busy || !server.trim() || !email} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  )
}

function Home({ account, onDisconnect }: { account: Account; onDisconnect: () => void }) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  const [waiting, setWaiting] = useState(0)
  const [recent, setRecent] = useState<Outcome[]>([])

  async function refresh() {
    setWaiting(await share.pending())
    setRecent(await share.recent())
  }

  // On launch, on coming back to the front, and from Send now. Reads first:
  // the share extension writes the same outbox and recent list, and reading
  // only after the drain left its saves off Recent while the drain re-sent
  // photos or waited out an unreachable server. Reads again after (finally, so
  // a failed drain still shows what changed).
  async function send() {
    await refresh()
    try {
      const outcomes = await share.drain()
      // Otherwise a removed key shows only as a count that never goes down.
      if (outcomes.some((o) => o.kind === 'signedOut')) setStatus(describe({ kind: 'signedOut' }))
    } finally {
      await refresh()
    }
  }

  useEffect(() => {
    send()
    const sub = AppState.addEventListener('change', (state) => state === 'active' && send())
    return () => sub.remove()
  }, [])

  async function save() {
    setSaving(true)
    try {
      const outcome = await share.saveNote(note.trim())
      setStatus(describe(outcome))
      // A refused note is not kept anywhere else: leave it in the box to fix.
      if (outcome.kind !== 'refused') setNote('')
    } finally {
      setSaving(false)
      await refresh()
    }
  }

  return (
    <View style={styles.stack}>
      <Text style={styles.title}>Connected to {account.server}</Text>
      <TextInput
        style={[styles.field, styles.note]}
        placeholder="A note"
        value={note}
        onChangeText={setNote}
        multiline
      />
      <Button title={saving ? 'Saving…' : 'Save'} onPress={save} disabled={saving || !note.trim()} />
      {status ? <Text>{status}</Text> : null}
      {waiting > 0 ? (
        <View style={styles.row}>
          <Text>{waiting} waiting to send</Text>
          <Button title="Send now" onPress={send} />
        </View>
      ) : null}
      {recent.length > 0 ? (
        <View>
          <Text style={styles.heading}>Recent</Text>
          {recent.map((o, i) => (
            <Text key={i}>{describe(o)}</Text>
          ))}
        </View>
      ) : null}
      <Button title="Disconnect" color="#b3261e" onPress={onDisconnect} />
    </View>
  )
}

// The share sheet's words (targets/share/ShareViewController.swift), so a note
// saved here reads like one shared from another app. Signed out is the one
// change: the sheet's "Sign in again in the Kothai app" is this app.
function describe(outcome: Outcome): string {
  switch (outcome.kind) {
    case 'saved':
      return 'Saved'
    case 'alreadySaved':
      return 'Already saved'
    case 'refused':
      return outcome.message
    case 'signedOut':
      return "This phone's key was removed. Disconnect, then connect again"
    case 'unreachable':
      return 'Saved on this phone, will send when Kothai can reach your server'
  }
}

const styles = StyleSheet.create({
  page: { padding: 20 },
  stack: { gap: 12 },
  title: { fontSize: 20, fontWeight: '600' },
  heading: { fontWeight: '600', marginBottom: 4 },
  notice: { color: '#555' },
  error: { color: '#b3261e' },
  field: { borderWidth: 1, borderColor: '#ccc', borderRadius: 8, padding: 12, fontSize: 16 },
  note: { minHeight: 120, textAlignVertical: 'top' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
})
