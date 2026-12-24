import { ApiRequestError } from '@kothai/api'
import { Geist_400Regular, Geist_500Medium } from '@expo-google-fonts/geist'
import { GeistMono_400Regular } from '@expo-google-fonts/geist-mono'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { drain } from '../../modules/kothai-share'
import { AccountProvider, useAccount } from '../lib/account'
import { useColors } from '../theme'
import { ConfirmProvider } from '../ui/Confirm'
import { NoticeProvider } from '../ui/Notice'

SplashScreen.preventAutoHideAsync()

export default function Root() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AccountProvider>
        <Data>
          <ConfirmProvider>
            <NoticeProvider>
              <Screens />
            </NoticeProvider>
          </ConfirmProvider>
        </Data>
      </AccountProvider>
    </GestureHandlerRootView>
  )
}

function Data({ children }: { children: React.ReactNode }) {
  const { leave } = useAccount()
  const onLeave = useRef(leave)
  useEffect(() => {
    onLeave.current = leave
  })
  const [client] = useState(() => {
    // The key was removed on the server. Nothing here works without it, and
    // unsent saves wait on the phone for the next sign-in.
    const onError = (e: Error) => {
      if (!(e instanceof ApiRequestError) || e.status !== 401) return
      client.clear()
      onLeave.current('This phone was signed out. Connect again to carry on')
    }
    const client = new QueryClient({
      queryCache: new QueryCache({ onError }),
      mutationCache: new MutationCache({ onError }),
      defaultOptions: {
        queries: {
          staleTime: 60_000,
          // Asking again cannot turn a refusal into an answer.
          retry: (n, e) => n < 2 && !(e instanceof ApiRequestError && e.status >= 400 && e.status < 500),
        },
      },
    })
    return client
  })
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function Screens() {
  const c = useColors()
  const { at } = useAccount()
  const [fontsReady, fontsFailed] = useFonts({ Geist_400Regular, Geist_500Medium, GeistMono_400Regular })
  const ready = (fontsReady || !!fontsFailed) && at !== undefined

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.bg)
  }, [c.bg])
  useEffect(() => {
    if (ready) SplashScreen.hideAsync()
  }, [ready])
  // Anything shared while the server was away goes as soon as the app is opened.
  useEffect(() => {
    if (!at) return
    drain().catch(() => {})
    const sub = AppState.addEventListener('change', s => {
      if (s === 'active') drain().catch(() => {})
    })
    return () => sub.remove()
  }, [at])

  if (!ready) return null
  return (
    <>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        {/* Each names the other: left to itself the router falls back to `phone`,
            the one screen always open, and the app started on it. */}
        <Stack.Protected guard={!!at} redirectTo="connect">
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="item/[id]" />
          <Stack.Screen name="space/[id]" />
          <Stack.Screen name="chat/[id]" />
          <Stack.Screen name="chats" />
          <Stack.Screen name="capture" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
        </Stack.Protected>
        <Stack.Protected guard={!at} redirectTo="(tabs)">
          <Stack.Screen name="connect" options={{ animation: 'fade' }} />
        </Stack.Protected>
        {/* A link can be opened connected or not. */}
        <Stack.Screen name="phone" />
      </Stack>
    </>
  )
}
