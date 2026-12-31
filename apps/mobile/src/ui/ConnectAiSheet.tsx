import { ApiRequestError, type Connected, type Settings } from '@kothai/api'
import { serviceOfKey } from '@kothai/api/keys'
import type { Body } from '@kothai/api/requests'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Linking, useWindowDimensions, View } from 'react-native'
import { useAccount } from '../lib/account'
import { indexWarning, type Job, servicesFor } from '../lib/ai'
import { BottomSheet } from './BottomSheet'
import { Button, Chip, Field, Row } from './controls'
import { Icon } from './Icon'
import { Text } from './Text'

export interface ConnectTo {
  title: string
  job?: Job // left out, everything goes to it
  address?: boolean // one of their own, in place of a service's key
}

// Pasting an AI key, or the address of a service of their own. The server says whose
// key it is, tries it and only then saves it.
export function ConnectAiSheet({
  cfg,
  to,
  open,
  onClose,
  onConnected,
}: {
  cfg: Settings
  to: ConnectTo
  open: boolean
  onClose: () => void
  onConnected: (c: Connected) => void
}) {
  const { height } = useWindowDimensions()
  const { api } = useAccount()
  const client = useQueryClient()
  const [key, setKey] = useState('')
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The server could not tell whose key it is, and has sent it nowhere.
  const [asking, setAsking] = useState(false)
  const [was, setWas] = useState(open)
  if (open !== was) {
    setWas(open)
    // A key is not left lying in a closed sheet.
    setKey('')
    setAddress('')
    setError('')
    setAsking(false)
  }
  const { job } = to
  const { data: ollama } = useQuery({
    queryKey: ['ollama'],
    queryFn: () => api.findOllama(),
    enabled: open && !to.address && job !== 'speech',
    staleTime: 0,
    retry: false,
  })
  const services = servicesFor(cfg, job)
  // Up to 3.0 a server did not say how its services' keys start.
  const from = serviceOfKey(
    key,
    services.filter(s => s.keyPrefixes),
  )
  const warning = indexWarning(cfg, job)

  const connect = async (where: Pick<Body<'connectAi'>, 'providerId' | 'baseUrl'> = {}) => {
    setBusy(true)
    setError('')
    try {
      const done = await api.connectAi({ ...where, ...(key.trim() && { key: key.trim() }), ...(job && { role: job }) })
      await client.invalidateQueries({ queryKey: ['settings'] })
      client.invalidateQueries({ queryKey: ['jobs'] })
      onConnected(done)
      onClose()
    } catch (e) {
      const unknown = e instanceof ApiRequestError && e.code === 'unknown_key'
      setAsking(unknown)
      if (!unknown) setError(e instanceof Error ? e.message : 'Could not reach Kothai. Try again')
    }
    setBusy(false)
  }
  const byAddress = () => connect({ baseUrl: address.trim() })
  // Speech too: Groq writes it out for a tenth of the price, and is no service
  // Kothai knows.
  const takesAddress = to.address || job === 'speech'

  return (
    <BottomSheet
      visible={open}
      onClose={onClose}
      scroll
      maxHeight={height * 0.86}
      contentContainerStyle={{ gap: 14, paddingBottom: 8 }}
      header={
        <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 12 }}>
          {to.title}
        </Text>
      }
    >
      {warning ? (
        <Text variant="ui" tone="mute">
          {warning}
        </Text>
      ) : null}
      {takesAddress ? (
        <Field
          value={address}
          onChangeText={setAddress}
          placeholder={job === 'speech' ? 'https://api.groq.com/openai/v1' : 'http://192.168.1.20:8000/v1'}
          accessibilityLabel={to.address ? 'Address' : 'Address, for a service not listed here'}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
      ) : null}
      <Field
        value={key}
        onChangeText={v => {
          setKey(v)
          // Another key may be from another service.
          setAsking(false)
          setError('')
        }}
        placeholder={to.address ? 'Key, if it needs one' : 'Paste your AI key'}
        accessibilityLabel={to.address ? 'Key, if it needs one' : 'AI key'}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        textContentType="none"
      />
      {error ? (
        <Text variant="ui" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      {asking ? (
        <View style={{ gap: 10 }}>
          <Text variant="ui" accessibilityLiveRegion="polite">
            Kothai doesn’t recognise this key, so it hasn’t sent it anywhere. Which service is it from?
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {services.map(s => (
              <Chip key={s.id} label={s.label} onPress={busy ? undefined : () => connect({ providerId: s.id })} />
            ))}
          </View>
        </View>
      ) : (
        <Button
          label="Connect"
          busy={busy}
          disabled={to.address ? !address.trim() : !key.trim() && !(takesAddress && address.trim())}
          onPress={takesAddress && address.trim() ? byAddress : () => connect()}
        />
      )}
      <Text variant="meta" tone="mute">
        {from ? `This key is from ${from.label}. ` : ''}Kept on your server only. It is never in a backup or an export,
        and goes only to {to.address ? 'that address' : 'the service it is from'}.
      </Text>
      {ollama?.found && !to.address && job !== 'speech' ? (
        <Row
          label="Use Ollama"
          detail={`It is running beside your server.${job ? '' : ' With it, nothing you save goes to an AI company'}`}
          onPress={busy ? undefined : () => connect({ providerId: 'ollama-local' })}
        />
      ) : null}
      {to.address ? null : (
        <View>
          <Text variant="meta" tone="mute" accessibilityRole="header" style={{ paddingBottom: 6 }}>
            Where to get a key
          </Text>
          {services.map((s, i) => (
            <Row
              key={s.id}
              first={!i}
              label={s.label}
              detail={s.note}
              trailing={<Icon name="open" size={16} />}
              onPress={s.keyUrl ? () => Linking.openURL(s.keyUrl!) : undefined}
            />
          ))}
        </View>
      )}
    </BottomSheet>
  )
}
