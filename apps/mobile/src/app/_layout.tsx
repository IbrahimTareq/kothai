import { Geist_400Regular, Geist_500Medium } from '@expo-google-fonts/geist'
import { GeistMono_400Regular } from '@expo-google-fonts/geist-mono'
import { QueryClientProvider } from '@tanstack/react-query'
import { useFonts } from 'expo-font'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useMemo } from 'react'
import { AppState } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { drain } from '../../modules/kothai-share'
import { AccountProvider, useAccount } from '../lib/account'
import { setTheme, theme } from '../lib/appearance'
import { libraryClient } from '../lib/queries'
import { useColors } from '../theme'
import { ConfirmProvider } from '../ui/Confirm'
import { NoticeProvider } from '../ui/Notice'
import { UpdateLine } from '../ui/UpdateLine'

SplashScreen.preventAutoHideAsync()
// Before anything is drawn, or the app opened in the phone's theme and changed.
setTheme(theme())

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
  const { isCurrent, leave } = useAccount()
  const client = useMemo(() => libraryClient(isCurrent, leave), [isCurrent, leave])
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
      {at ? <UpdateLine /> : null}
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg } }}>
        {/* Each names the other: left to itself the router falls back to `phone`,
            the one screen always open, and the app started on it. */}
        <Stack.Protected guard={!!at} redirectTo="connect">
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="item/[id]" />
          <Stack.Screen name="space/[id]" />
          <Stack.Screen name="chat/[id]" />
          <Stack.Screen name="chats" />
          <Stack.Screen name="search" />
          <Stack.Screen name="trash" />
          <Stack.Screen name="settings/ai" />
          <Stack.Screen name="settings/import" />
          <Stack.Screen name="settings/backups" />
          <Stack.Screen name="settings/keys" />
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
