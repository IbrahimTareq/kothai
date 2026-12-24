import { createClient } from '@kothai/api'
import { fetch } from 'expo/fetch'
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Platform } from 'react-native'
import { clearCredentials, connected, setCredentials, type Credentials } from '../../modules/kothai-share'
import { keepCurrent } from './current'

// Expo's own fetch, passed in: React Native's cannot stream an answer, and it
// flattens every failure to "Network request failed" while Expo's keeps the
// reason, which is how check.ts tells iOS's block on http from a server that is down.
export const appFetch = fetch as unknown as typeof globalThis.fetch

export const PHONE = Platform.OS === 'ios' ? 'iPhone' : 'Android phone'

const client = (at: Credentials) => createClient({ baseUrl: at.server, token: at.token, fetch: appFetch })
export type Api = ReturnType<typeof client>

interface Account {
  // undefined until the keychain has been read.
  at: Credentials | null | undefined
  api: Api
  // Why the connect screen is up, when it is not a first visit.
  reason: string
  // Answers the connection it replaced.
  signIn: (at: Credentials) => Promise<Credentials | null>
  // Both are about the `at` they came with, which a slow answer can outlive.
  isCurrent: () => boolean
  leave: (reason?: string) => Promise<void>
}
const Context = createContext<Account | null>(null)

export function AccountProvider({ children }: { children: ReactNode }) {
  const [at, setAt] = useState<Credentials | null | undefined>(undefined)
  const [reason, setReason] = useState('')
  const [current] = useState(() =>
    keepCurrent<Credentials>({
      store: setCredentials,
      clear: clearCredentials,
      show: (next, why) => {
        setReason(why)
        setAt(next)
      },
    }),
  )
  useEffect(() => {
    connected()
      .then(was => {
        // From when the app only saved: its key cannot read the library. Kept,
        // so sharing goes on working until this sign-in replaces it.
        if (was && !was.keyId) setReason('Sign in again to see your library here')
        const found = was?.keyId ? was : null
        current.start(found)
        setAt(found)
      })
      .catch(() => setAt(null))
  }, [current])
  const bound = useMemo(
    () => ({
      isCurrent: () => current.is(at ?? null),
      leave: (why = '') => current.leave(at ?? null, why),
    }),
    [at, current],
  )
  const value: Account = {
    at,
    // Only screens behind sign-in use it.
    api: client(at ?? { server: '', token: '', keyName: '', keyId: '' }),
    reason,
    signIn: current.signIn,
    ...bound,
  }
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export function useAccount() {
  const account = useContext(Context)
  if (!account) throw new Error('useAccount outside AccountProvider')
  return account
}
