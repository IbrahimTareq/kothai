import { useQueryClient } from '@tanstack/react-query'
import { File, Paths } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { router } from 'expo-router'
import { useState } from 'react'
import { ScrollView } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { save, saveFile, type Outcome } from '../../modules/kothai-share'
import { useAccount } from '../lib/account'
import { haptics } from '../lib/haptics'
import { savePhotos } from '../lib/photos'
import { PAGE } from '../theme'
import { Button, Field } from '../ui/controls'
import { Bar } from '../ui/Header'
import { KeyboardAvoider } from '../ui/KeyboardAvoider'
import { useNotice } from '../ui/Notice'
import { Text } from '../ui/Text'

// The words the share sheets use (ShareViewController.swift, ShareActivity.kt).
function said(outcomes: Outcome[]): string {
  const refused = outcomes.find(o => o.kind === 'refused')
  if (refused) return refused.message
  if (outcomes.some(o => o.kind === 'signedOut')) return 'Sign in again in the Kothai app'
  if (outcomes.some(o => o.kind === 'unreachable'))
    return 'Saved on this phone, will send when Kothai can reach your server'
  if (outcomes.some(o => o.kind === 'alreadySaved')) return 'Already saved'
  return outcomes.length > 1 ? `Saved ${outcomes.length}` : 'Saved'
}

export default function Capture() {
  const insets = useSafeAreaInsets()
  const client = useQueryClient()
  const { isCurrent } = useAccount()
  const say = useNotice()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')

  const run = async (work: () => Promise<Outcome[]>) => {
    setBusy(true)
    setProblem('')
    try {
      const outcomes = await work()
      // Back would close a screen of the new library.
      if (!isCurrent()) return
      if (!outcomes.length) return
      const refused = outcomes.length === 1 && outcomes[0].kind === 'refused'
      // Refused, it was not kept: what was typed stays, to be changed.
      if (refused) return setProblem(said(outcomes))
      haptics.success()
      client.invalidateQueries({ queryKey: ['items'] })
      router.back()
      say(said(outcomes))
    } catch (e) {
      setProblem(`Couldn't keep this on your phone. ${e instanceof Error ? e.message : ''}`)
    } finally {
      setBusy(false)
    }
  }

  const photos = () =>
    run(async () => {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 1,
      })
      return savePhotos(
        picked.assets ?? [],
        (a, i) => saveFile(a.uri, a.fileName ?? `Photo ${i + 1}.jpg`, a.mimeType ?? ''),
        // Only a copy in the app's own cache, never the person's photo.
        a => {
          const copy = new File(a.uri)
          if (a.uri.startsWith(Paths.cache.uri) && copy.exists) copy.delete()
        },
      )
    })

  return (
    <KeyboardAvoider>
      <Bar title="Save to Kothai" close />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: PAGE, gap: 12 }}
        keyboardShouldPersistTaps="handled"
      >
        <Field
          value={text}
          onChangeText={setText}
          placeholder="Paste a link or write a note"
          accessibilityLabel="Link or note"
          multiline
          autoFocus
          style={{ minHeight: 180, textAlignVertical: 'top' }}
        />
        {problem ? <Text tone="danger">{problem}</Text> : null}
        <Button label="Save" disabled={!text.trim()} busy={busy} onPress={() => run(async () => [await save(text)])} />
        <Button
          tone="line"
          icon="photo"
          label="Choose photos"
          disabled={busy}
          onPress={photos}
          style={{ marginBottom: insets.bottom }}
        />
      </ScrollView>
    </KeyboardAvoider>
  )
}
