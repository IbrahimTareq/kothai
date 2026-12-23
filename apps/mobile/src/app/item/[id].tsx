import type { Item, ItemDetail } from '@kothai/api'
import { Directory, File, Paths } from 'expo-file-system'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef, useState, type ComponentRef } from 'react'
import { Linking, Pressable, ScrollView, type TextInput, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { openFile } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { useItem, useItemActions, useSpaces } from '../../lib/data'
import { pictureSource } from '../../lib/picture'
import { fileName } from '../../lib/plain'
import { isMediaFirst, opensIn, sourceLabel } from '../../lib/source'
import { spaceLabel } from '../../lib/spaces'
import { when } from '../../lib/when'
import { PAGE, radius, useColors } from '../../theme'
import { BottomSheet } from '../../ui/BottomSheet'
import { useConfirm } from '../../ui/Confirm'
import { Button, Chip, Field, IconButton, Message } from '../../ui/controls'
import { Bar } from '../../ui/Header'
import { Markdown } from '../../ui/Markdown'
import { useNotice } from '../../ui/Notice'
import { Picture } from '../../ui/Picture'
import { Skeleton } from '../../ui/Skeleton'
import { SpacePicker } from '../../ui/Spaces'
import { Text } from '../../ui/Text'

type Shown = Item & Partial<ItemDetail>
type Sheet = 'spaces' | 'tag' | 'note' | null

export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const insets = useSafeAreaInsets()
  const confirm = useConfirm()
  const say = useNotice()
  const { data: item, error, refetch, isPlaceholderData } = useItem(id)
  const { update, slides, remove } = useItemActions(id)
  const spaces = useSpaces().data ?? []
  const [sheet, setSheet] = useState<Sheet>(null)

  // Only its own: a slow save can finish after another sheet was opened.
  const closed = (which: Sheet) => setSheet(up => (up === which ? null : up))

  // A carousel's other pictures are fetched the first time it is opened.
  const post = !!item && !isPlaceholderData && /instagram\.com\/p\//i.test(item.url ?? '') && !item.slides.length
  const { mutate: loadSlides, isIdle } = slides
  useEffect(() => {
    if (post && isIdle) loadSlides()
  }, [post, isIdle, loadSlides])

  if (!item)
    return (
      <>
        <Bar />
        {error ? (
          <Message
            title="Couldn't open this"
            body={error.message}
            action={{ label: 'Try again', onPress: () => refetch() }}
          />
        ) : (
          <View style={{ padding: PAGE, gap: 16 }}>
            <Skeleton height={260} />
            <Skeleton height={22} width="80%" />
          </View>
        )}
      </>
    )

  // A note's title is its own first line: said once.
  const note =
    item.type === 'note' && item.note.startsWith(item.title) ? item.note.slice(item.title.length).trim() : item.note
  const inSpaces = spaces.filter(s => s.itemIds.includes(id))
  const yourNote = (
    <Section title={item.type === 'note' ? undefined : 'Your note'}>
      <Pressable
        onPress={() => setSheet('note')}
        accessibilityRole="button"
        accessibilityLabel={item.note ? 'Edit note' : 'Add a note'}
      >
        {note ? <Markdown text={note} /> : <Text tone="mute">{item.note ? 'Edit' : 'Add a note'}</Text>}
      </Pressable>
    </Section>
  )
  return (
    <>
      <Bar title={sourceLabel(item)}>
        <IconButton
          icon="trash"
          size={20}
          label="Delete"
          onPress={() =>
            confirm({
              title: 'Delete this?',
              body: 'It goes from your library on every device. This cannot be undone.',
              confirm: 'Delete',
              onConfirm: () => remove.mutate(undefined, { onSuccess: () => router.back() }),
            })
          }
        />
      </Bar>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }} showsVerticalScrollIndicator={false}>
        <Pictures item={item} />
        <View style={{ padding: PAGE, gap: 20 }}>
          <View style={{ gap: 8 }}>
            {item.type === 'image' || (item.type === 'note' && !item.title) ? null : (
              <Text variant={isMediaFirst(item) ? 'title' : 'display'} accessibilityRole="header" selectable>
                {item.title || sourceLabel(item)}
              </Text>
            )}
            <Text variant="label" tone="mute">
              {when(item.createdAt)}
            </Text>
          </View>

          <Open item={item} />
          {/* Your note leads and the gist sits under it; with none, the gist leads. */}
          {item.note ? yourNote : null}
          <Words item={item} loading={isPlaceholderData} failed={!!error} />
          {item.note ? null : yourNote}

          <Section title="Tags">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {item.tags.map(t => (
                <Chip
                  key={t}
                  label={t}
                  onPress={() =>
                    confirm({
                      title: `Remove “${t}”?`,
                      confirm: 'Remove tag',
                      onConfirm: () =>
                        update.mutate(
                          { tags: item.tags.filter(x => x !== t) },
                          { onError: e => say(`Not saved. ${e.message}`) },
                        ),
                    })
                  }
                />
              ))}
              <Chip label="Add" icon="add" onPress={() => setSheet('tag')} />
            </View>
          </Section>

          <Section title="Spaces">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {inSpaces.map(s => (
                <Chip
                  key={s.id}
                  label={spaceLabel(spaces, s.id)}
                  onPress={() => router.push({ pathname: '/space/[id]', params: { id: s.id } })}
                />
              ))}
              <Chip
                label={inSpaces.length ? 'Change' : 'Add to a space'}
                icon="add"
                onPress={() => setSheet('spaces')}
              />
            </View>
          </Section>
        </View>
      </ScrollView>
      <SpacePicker item={id} open={sheet === 'spaces'} onClose={() => setSheet(null)} />
      <Edit
        key={`${sheet === 'tag'}`}
        title="Add a tag"
        open={sheet === 'tag'}
        start=""
        onClose={() => closed('tag')}
        onSave={async t => {
          const tag = t.trim()
          if (tag && !item.tags.includes(tag)) await update.mutateAsync({ tags: [...item.tags, tag] })
        }}
      />
      <Edit
        key={`note${sheet === 'note'}`}
        title="Your note"
        long
        open={sheet === 'note'}
        start={item.note}
        onClose={() => closed('note')}
        onSave={note => update.mutateAsync({ note })}
      />
    </>
  )
}

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      {title ? (
        <Text variant="meta" tone="mute" accessibilityRole="header">
          {title}
        </Text>
      ) : null}
      {children}
    </View>
  )
}

function Pictures({ item }: { item: Shown }) {
  const c = useColors()
  const { width, height } = useWindowDimensions()
  const [page, setPage] = useState(0)
  if (item.slides.length > 1) {
    const tall = Math.min(width / (item.thumbRatio ?? 0.8), height * 0.7)
    return (
      <View>
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={e => setPage(Math.round(e.nativeEvent.contentOffset.x / width))}
        >
          {item.slides.map((s, i) => (
            <Picture
              key={s}
              path={s}
              fit="contain"
              alt={`Picture ${i + 1} of ${item.slides.length}`}
              style={{ width, height: tall, aspectRatio: undefined }}
            />
          ))}
        </ScrollView>
        <Text variant="label" tone="mute" style={{ textAlign: 'center', paddingTop: 10 }}>
          {page + 1} / {item.slides.length}
        </Text>
      </View>
    )
  }
  const path = item.type === 'image' ? (item.file ?? item.thumb) : item.thumb
  if (!path) return null
  return (
    <Picture
      path={path}
      ratio={item.thumbRatio}
      fit="contain"
      alt={item.title}
      style={{ maxHeight: height * 0.7, backgroundColor: c.panel }}
    />
  )
}

function Open({ item }: { item: Shown }) {
  const { at } = useAccount()
  const say = useNotice()
  const [busy, setBusy] = useState(false)
  const { url, file } = item
  if (url)
    return (
      <Button
        icon="open"
        label={`Open ${opensIn(item)}`}
        onPress={() => Linking.openURL(url).catch(() => say('Nothing on this phone opens that link'))}
      />
    )
  if (item.type !== 'pdf' || !file || !at) return null
  const read = async () => {
    const from = pictureSource(at, file)
    if (!from) return
    setBusy(true)
    try {
      // The viewer shows the file's name, so it is the title; the folder tells two alike apart.
      const dir = new Directory(Paths.cache, 'viewer', item.id)
      dir.create({ idempotent: true, intermediates: true })
      const copy = new File(dir, `${fileName(item.title)}.pdf`)
      if (!copy.exists) await File.downloadFileAsync(from.uri, copy, { headers: from.headers })
      if (!(await openFile(copy.uri))) say('Nothing on this phone opens a PDF')
    } catch {
      say("Couldn't download it. Check your connection")
    }
    setBusy(false)
  }
  return <Button icon="pdf" label="Open PDF" busy={busy} onPress={read} />
}

function Words({ item, loading, failed }: { item: Shown; loading: boolean; failed: boolean }) {
  const lede = item.summary || item.siteText
  return (
    <>
      {lede ? (
        <Text variant="reading" tone="dim" selectable>
          {lede}
        </Text>
      ) : null}
      {item.problem ? <Text tone="mute">{item.problem}</Text> : null}
      {item.textSource === 'article' && item.text ? <Markdown text={item.text} /> : null}
      {item.textSource === 'page' && item.text
        ? item.text
            .split(/\n+/)
            .filter(p => p.trim())
            .map((p, i) => (
              <Text key={i} variant="reading" tone="dim" selectable>
                {p}
              </Text>
            ))
        : null}
      {/* A failed read is not the same as nothing saved. */}
      {loading && failed && item.type !== 'note' ? <Text tone="mute">Couldn't load the saved copy.</Text> : null}
    </>
  )
}

function Edit({
  title,
  open,
  start,
  long,
  onSave,
  onClose,
}: {
  title: string
  open: boolean
  start: string
  long?: boolean
  onSave: (text: string) => Promise<unknown>
  onClose: () => void
}) {
  const [text, setText] = useState(start)
  const field = useRef<ComponentRef<typeof TextInput>>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  // Closed only once it is saved: it used to close first, and a note typed with
  // the server out of reach was gone.
  const save = async () => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      await onSave(text)
      onClose()
    } catch (e) {
      setProblem(`Not saved. ${e instanceof Error ? e.message : ''}`)
    }
    setBusy(false)
  }
  return (
    <BottomSheet visible={open} onClose={onClose} onShown={() => field.current?.focus()}>
      <Text variant="title" accessibilityRole="header" style={{ marginTop: 20, marginBottom: 16 }}>
        {title}
      </Text>
      <Field
        value={text}
        onChangeText={setText}
        accessibilityLabel={title}
        ref={field}
        multiline={long}
        onSubmitEditing={long ? undefined : save}
        returnKeyType={long ? undefined : 'done'}
        style={long ? { height: 160, textAlignVertical: 'top', borderRadius: radius.card } : undefined}
      />
      {problem ? (
        <Text tone="danger" accessibilityLiveRegion="polite" style={{ marginTop: 12 }}>
          {problem}
        </Text>
      ) : null}
      <Button label="Save" busy={busy} onPress={save} style={{ marginTop: 12 }} />
    </BottomSheet>
  )
}
