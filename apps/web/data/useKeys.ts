// The named keys in Settings. A new key's token is held here only until the
// next change or until Settings closes: the server kept just its hash, so once
// this is gone it cannot be shown again.
import { useCallback, useEffect, useState } from 'react'
import type { Key, KeyScope } from '@kothai/api'
import { API, apiError } from './api'

export function useKeys() {
  const [keys, setKeys] = useState<Key[] | null>(null)
  const [shown, setShown] = useState<{ id: string; token: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    API.keys()
      .then(setKeys)
      .catch(e => setError(apiError(e, 'Could not load your keys.')))
  }, [])

  // A phone makes its own key, so the list can change with nothing done here.
  // `shown` is left alone: the token on screen cannot be had again.
  const refresh = useCallback(async () => setKeys(await API.keys()), [])

  // Whether it worked, so the section keeps what was typed when it did not.
  const run = useCallback(async (fn: () => Promise<void>, fallback: string): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(apiError(e, fallback))
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  const create = (name: string, scope: KeyScope) =>
    run(async () => {
      const { key, token } = await API.createKey({ name, scope })
      setKeys(k => [...(k ?? []), key])
      setShown({ id: key.id, token })
    }, 'Could not make a key. Check the server and try again.')

  const remove = (id: string) =>
    run(async () => {
      await API.removeKey(id)
      setKeys(k => (k ?? []).filter(key => key.id !== id))
      setShown(s => (s?.id === id ? null : s))
    }, 'Could not remove the key. Check the server and try again.')

  return { keys, shown, busy, error, create, remove, refresh }
}
