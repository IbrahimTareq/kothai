// The keys that let an assistant, a script or another phone reach Kothai. A new
// key's token is in the answer that made it and nowhere else: closed, it is gone.
import type { Key } from '@kothai/api'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Linking, Share, View } from 'react-native'
import { useAccount } from '../../lib/account'
import { useKeys } from '../../lib/settings'
import { keyLine } from '../../lib/standing'
import { BottomSheet } from '../../ui/BottomSheet'
import { useConfirm } from '../../ui/Confirm'
import { Button, Choice, Field, Row } from '../../ui/controls'
import { useNotice } from '../../ui/Notice'
import { More, SettingsPage } from '../../ui/SettingsPage'
import { Text } from '../../ui/Text'

const MEANS = {
  save: 'Can add links, notes, images and PDFs. It cannot read, change or delete anything.',
  full: 'Can do everything you can here, deleting included.',
}

export default function Keys() {
  const { at, api } = useAccount()
  const client = useQueryClient()
  const confirm = useConfirm()
  const say = useNotice()
  const keys = useKeys()
  const [making, setMaking] = useState<'key' | 'assistant'>('key')
  const [open, setOpen] = useState(false)
  const remove = useMutation({
    mutationFn: (id: string) => api.removeKey(id),
    onSuccess: () => say('Key removed'),
    onError: e => say(`Not removed. ${e.message}`),
    onSettled: () => client.invalidateQueries({ queryKey: ['keys'] }),
  })
  const ask = (k: Key) =>
    confirm({
      title: `Remove “${k.name}”?`,
      body: 'Anything using this key stops working.',
      confirm: 'Remove key',
      onConfirm: () => remove.mutate(k.id),
    })
  const make = (what: 'key' | 'assistant') => {
    setMaking(what)
    setOpen(true)
  }
  return (
    <SettingsPage title="Phone & keys" waits={keys}>
      <View>
        <Row
          first
          icon="spark"
          label="Connect an assistant"
          detail="Let Claude search and read your library. It cannot change anything"
          trailing={<More />}
          onPress={() => make('assistant')}
        />
        <Row
          icon="add"
          label="New key"
          detail="For a Shortcut, a script or another app. One for each, so you can remove one without the others"
          trailing={<More />}
          onPress={() => make('key')}
        />
      </View>
      <View>
        {keys.data?.map((k, i) =>
          k.id === at?.keyId ? (
            // Removed here it would sign this phone out with nothing said: Disconnect does it.
            <Row key={k.id} first={!i} icon="key" label={k.name} detail="This phone" />
          ) : (
            <Row
              key={k.id}
              first={!i}
              icon={k.scope === 'mcp' ? 'spark' : 'key'}
              label={k.name}
              detail={keyLine(k)}
              trailing={
                <Text variant="ui" tone="mute">
                  Remove
                </Text>
              }
              onPress={() => ask(k)}
            />
          ),
        )}
      </View>
      <NewKeySheet what={making} open={open} onClose={() => setOpen(false)} />
    </SettingsPage>
  )
}

function NewKeySheet({ what, open, onClose }: { what: 'key' | 'assistant'; open: boolean; onClose: () => void }) {
  const { at, api } = useAccount()
  const client = useQueryClient()
  const [name, setName] = useState('')
  const [scope, setScope] = useState<'save' | 'full'>('save')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [was, setWas] = useState(open)
  if (open !== was) {
    setWas(open)
    if (open) {
      setName(what === 'assistant' ? 'Claude' : '')
      setScope('save')
      setToken('')
      setError('')
    }
  }
  if (!at) return null
  const assistant = what === 'assistant'
  // Pressed twice, it made two.
  const make = async () => {
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      setToken((await api.createKey({ name: name.trim(), scope: assistant ? 'mcp' : scope })).token)
      client.invalidateQueries({ queryKey: ['keys'] })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make a key')
    }
    setBusy(false)
  }
  return (
    <BottomSheet visible={open} onClose={onClose}>
      <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 12 }}>
        {assistant ? 'Connect an assistant' : token ? 'Your new key' : 'New key'}
      </Text>
      <View style={{ gap: 14 }}>
        {!token ? (
          <>
            <Field
              value={name}
              onChangeText={setName}
              placeholder={assistant ? 'Claude' : 'iPhone Shortcut'}
              accessibilityLabel={assistant ? "Assistant's name" : 'Key name'}
              maxLength={100}
              returnKeyType="done"
              onSubmitEditing={make}
            />
            {assistant ? null : (
              <>
                <Choice value={scope} options={{ save: 'Save only', full: 'Full access' }} onChange={setScope} />
                <Text variant="ui" tone="mute">
                  {MEANS[scope]}
                </Text>
              </>
            )}
            {error ? (
              <Text variant="ui" tone="danger" accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            <Button label="Make key" busy={busy} disabled={!name.trim()} onPress={make} />
          </>
        ) : assistant ? (
          <>
            <Text variant="ui" tone="mute">
              Copy these now: they are shown only once. For Claude on the web and phone, add a custom connector with
              this address. Anyone with it can read your library until you remove the key.
            </Text>
            <Secret label="Copy or share the address" value={`${at.server}/mcp/${token}`} />
            {at.server.startsWith('https://') ? null : (
              <Text
                variant="ui"
                tone="danger"
                onPress={() => Linking.openURL('https://getkothai.com/docs/running-it/remote-access')}
              >
                Claude on the web and phone can’t reach this address. It needs a public https address. See Remote access
              </Text>
            )}
            <Text variant="ui" tone="mute">
              For Claude Code, run:
            </Text>
            <Secret
              label="Copy or share the command"
              value={`claude mcp add --transport http kothai ${at.server}/mcp --header "Authorization: Bearer ${token}"`}
            />
          </>
        ) : (
          <>
            <Text variant="ui" tone="mute">
              Copy it now: it is shown only once. Send it as “Authorization: Bearer …”.
            </Text>
            <Secret label="Copy or share the key" value={token} />
          </>
        )}
      </View>
    </BottomSheet>
  )
}

// The phone's own share sheet copies, and sends it to the computer it is for.
function Secret({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 10 }}>
      <Text variant="ui" selectable numberOfLines={4}>
        {value}
      </Text>
      <Button tone="line" icon="copy" label={label} onPress={() => Share.share({ message: value })} />
    </View>
  )
}
