import { useQueryClient } from '@tanstack/react-query'
import { File, Paths } from 'expo-file-system'
import { Image } from 'expo-image'
import * as ImagePicker from 'expo-image-picker'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Keyboard, Pressable, ScrollView, type TextInput, View } from 'react-native'
import { nameOf, save, saveFile } from '../../modules/kothai-share'
import { useAccount } from '../lib/account'
import { type Attached, kindOf, said, saveAll, whyNotAttach, willSave } from '../lib/attach'
import { haptics } from '../lib/haptics'
import { radius, useColors } from '../theme'
import { BottomSheet } from './BottomSheet'
import { Round } from './controls'
import { Icon } from './Icon'
import { useNotice } from './Notice'
import { Text } from './Text'
import { WriteBox } from './WriteBox'

const TILE = 60

// Everything there is to add, in one box: typed, pasted, spoken or picked. What is
// picked waits in it to be looked over, and nothing in it is lost by closing it.
export function AddSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const client = useQueryClient()
  const { isCurrent } = useAccount()
  const say = useNotice()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attached[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const field = useRef<ComponentRef<typeof TextInput>>(null)

  // Back from a picker, Android gives the search under this sheet the keyboard, and
  // closing the sheet left it up.
  useEffect(() => {
    if (open) return
    const id = setTimeout(Keyboard.dismiss, 350)
    return () => clearTimeout(id)
  }, [open])

  const attach = async (pick: () => Promise<Attached[]>) => {
    setProblem('')
    try {
      const picked = await pick()
      setFiles(had => [...had, ...picked.filter(f => !whyNotAttach(f))])
      setProblem(picked.map(whyNotAttach).find(Boolean) ?? '')
    } catch (e) {
      console.warn('[add]', e)
      setProblem("Couldn't open that. Try again")
    }
  }
  const remove = (f: Attached) => {
    setFiles(files.filter(x => x !== f))
    drop(f)
  }
  const run = async () => {
    setBusy(true)
    setProblem('')
    let left = ''
    try {
      const outcomes = await saveAll(
        text,
        files,
        { save, saveFile: f => saveFile(f.uri, f.name, f.mime), drop },
        (words, rest, why) => {
          setText(words)
          setFiles(rest)
          left = why
        },
      )
      // Of the library it was for, not of one connected since.
      if (!isCurrent()) return
      if (outcomes.length) {
        haptics.success()
        client.invalidateQueries({ queryKey: ['items'] })
      }
      if (left) return setProblem(left)
      onClose()
      say(said(outcomes))
    } catch (e) {
      // Its own words are the phone's, about a decoder or a file descriptor.
      console.warn('[add]', e)
      setProblem("Couldn't save what is left here. Try again")
    } finally {
      setBusy(false)
    }
  }
  const will = willSave(text, files)
  return (
    <BottomSheet visible={open} onClose={onClose} onShown={() => field.current?.focus()}>
      <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 16 }}>
        Add to Kothai
      </Text>
      <WriteBox
        open={open}
        text={text}
        onText={setText}
        onProblem={setProblem}
        label="A link or a note"
        placeholder="Paste a link, write or say something"
        field={field}
        above={files.length ? <Tray files={files} onRemove={busy ? undefined : remove} /> : null}
        tools={
          <>
            <Round quiet icon="photo" label="Add photos" disabled={busy} onPress={() => attach(photos)} />
            <Round
              quiet
              icon="camera"
              label="Take a photo"
              disabled={busy}
              onPress={async () => {
                const { granted } = await ImagePicker.requestCameraPermissionsAsync()
                if (granted) return attach(camera)
                setProblem("Allow the camera for Kothai in your phone's settings")
              }}
            />
            <Round quiet icon="clip" label="Add files" disabled={busy} onPress={() => attach(documents)} />
          </>
        }
        button={{ icon: 'check', label: 'Save', disabled: !will, busy, onPress: run }}
      />
      {/* Always a line high: it came and went under the thumb. */}
      <Text
        variant="meta"
        tone={problem ? 'danger' : 'mute'}
        accessibilityLiveRegion="polite"
        style={{ marginTop: 12, minHeight: 18 }}
      >
        {problem || (busy ? 'Saving…' : will || 'Links, notes, photos, PDFs and recordings')}
      </Text>
    </BottomSheet>
  )
}

function Tray({ files, onRemove }: { files: Attached[]; onRemove?: (f: Attached) => void }) {
  const c = useColors()
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 8, paddingHorizontal: 14, paddingTop: 14 }}
    >
      {files.map(f => (
        <Pressable
          key={f.uri}
          disabled={!onRemove}
          onPress={() => onRemove?.(f)}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${f.name}`}
          style={{ height: TILE, borderRadius: radius.tile, overflow: 'hidden', backgroundColor: c.panel }}
        >
          {kindOf(f) === 'photo' ? (
            <Image source={{ uri: f.uri }} style={{ width: TILE, height: TILE }} contentFit="cover" />
          ) : (
            <View
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 30 }}
            >
              <Icon name={kindOf(f) === 'PDF' ? 'pdf' : 'audio'} size={18} color={c.mute} />
              <Text variant="meta" numberOfLines={2} style={{ maxWidth: 130 }}>
                {f.name}
              </Text>
            </View>
          )}
          <View
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
              width: 20,
              height: 20,
              borderRadius: 10,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(0,0,0,0.6)',
            }}
          >
            <Icon name="close" size={10} color="#fff" />
          </View>
        </Pressable>
      ))}
    </ScrollView>
  )
}

const fromPicker = ({ assets }: ImagePicker.ImagePickerResult): Attached[] =>
  (assets ?? []).map((a, i) => ({
    uri: a.uri,
    name: a.fileName ?? `Photo ${i + 1}.jpg`,
    mime: a.mimeType ?? 'image/jpeg',
    size: a.fileSize,
  }))
const photos = async () =>
  fromPicker(
    await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 1 }),
  )
const camera = async () => fromPicker(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 }))
const documents = async (): Promise<Attached[]> => {
  const picked = await File.pickFileAsync({
    multipleFiles: true,
    mimeTypes: ['image/*', 'application/pdf', 'audio/*'],
  })
  if (picked.canceled) return []
  return Promise.all(
    picked.result.map(async f => ({ uri: f.uri, name: (await nameOf(f.uri)) ?? f.name, mime: f.type, size: f.size })),
  )
}

// Only a copy in the app's own cache, never the person's own file.
function drop({ uri }: Attached) {
  const copy = new File(uri)
  if (uri.startsWith(Paths.cache.uri) && copy.exists) copy.delete()
}
