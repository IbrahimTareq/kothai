// Pasting an AI key, in first run and in Settings. The server says whose it is,
// tries it and saves it; when it cannot tell, `asking` is set and connect() is
// called again with the service the person picked.
import { useState } from 'react'
import type { Connected } from '@kothai/api'
import type { Body } from '@kothai/api/requests'
import { API, apiError } from './api'

export function useConnectAi(
  onConnected: (c: Connected) => void | Promise<void>,
  role?: 'embed' | 'vision' | 'speech',
) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  const connect = async (to: Pick<Body<'connectAi'>, 'providerId' | 'baseUrl'> = {}) => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const done = await API.connectAi({ ...to, ...(key.trim() && { key }), ...(role && { role }) })
      setKey('')
      setAsking(false)
      await onConnected(done)
    } catch (e) {
      const unknown = (e as { code?: string }).code === 'unknown_key'
      setAsking(unknown)
      if (!unknown) setError(apiError(e, 'Could not reach Kothai. Try again.'))
    }
    setBusy(false)
  }

  return {
    key,
    // A different key may be from a different service.
    setKey: (v: string) => {
      setKey(v)
      setAsking(false)
      setError(null)
    },
    busy,
    error,
    asking,
    connect,
  }
}
