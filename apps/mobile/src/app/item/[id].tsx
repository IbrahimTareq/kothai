import type { Item, ItemDetail } from '@kothai/api'
import { citedPassage } from '@kothai/api/highlights'
import { timeAt } from '@kothai/api/transcript'
import { youtubeVideoId } from '@kothai/api/youtube'
import { Directory, File, Paths } from 'expo-file-system'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { useCallback, useDeferredValue, useEffect, useRef, useState, type ComponentRef } from 'react'
import { Linking, Pressable, ScrollView, type TextInput, useWindowDimensions, View } from 'react-native'
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { openFile } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { useBeside, useHasPiles, useItem, useItemActions, useSpaces } from '../../lib/data'
import { pictureSource } from '../../lib/picture'
import { fileName } from '../../lib/plain'
import { brandOf, isMediaFirst, opensIn, sourceLabel } from '../../lib/source'
import { spaceLabel } from '../../lib/spaces'
import { when } from '../../lib/when'
import { PAGE, radius } from '../../theme'
import { AskItem } from '../../ui/AskItem'
import { BottomSheet } from '../../ui/BottomSheet'
import { useConfirm } from '../../ui/Confirm'
import { FoundLists } from '../../ui/Found'
import { Button, Chip, Field, IconButton, Message } from '../../ui/controls'
import { Bar } from '../../ui/Header'
import { Markdown } from '../../ui/Markdown'
import { useNotice } from '../../ui/Notice'
import { Page, Pager } from '../../ui/Pager'
import { Picture } from '../../ui/Picture'
import { Player, type PlayerHandle, silence } from '../../ui/Player'
import { CitedWords, Highlights, Section, TranscriptState, useJump, Words } from '../../ui/Reading'
import { Skeleton } from '../../ui/Skeleton'
import { SpacePicker } from '../../ui/Spaces'
import { Text } from '../../ui/Text'
import { Video } from '../../ui/Video'

type Shown = Item & Partial<ItemDetail>
type Sheet = 'spaces' | 'tag' | 'note' | null
type Cite = { id: number; text: string | null }

// The save that was tapped, and a swipe away the ones beside it in that list.
// Opened from a citation, at the passage it names (`passage`), which must
// still hold the words the answer was given (`words`; a link with none trusts
// the id). The saves beside it open at the top, and so does it once swiped
// away from: kept, coming back to it scrolled to the passage again.
export default function ItemScreen() {
  const opened = useLocalSearchParams<{ id: string; list?: string; passage?: string; words?: string }>()
  const [cite, setCite] = useState<Cite | null>(() =>
    opened.passage ? { id: Number(opened.passage), text: opened.words ?? null } : null,
  )
  const [id, setId] = useState(opened.id)
  const { ids, at } = useBeside(id, opened.list)
  // Not before the first swipe: most saves are opened, read and closed.
  const [swiping, setSwiping] = useState(false)
  // After the one landed on: built with it, a long article next door held the
  // bar on the last save's name for most of a second.
  const near = useDeferredValue(at)
  return (
    <>
      {/* On iOS 26 a swipe right anywhere goes back, which is also the save before. */}
      <Stack.Screen options={{ fullScreenGestureEnabled: at === 0 }} />
      <TopBar id={id} passages={!!cite} />
      <Pager
        count={ids.length}
        active={at}
        over
        onBegin={() => setSwiping(true)}
        onTurn={page => {
          setId(ids[page])
          setCite(null)
        }}
      >
        {pages =>
          ids.map((i, page) =>
            page === at || (swiping && Math.abs(page - near) <= 1) ? (
              <Page key={i} page={page} at={pages} focused={page === at}>
                <Save id={i} focused={page === at} cited={i === opened.id ? cite : null} />
              </Page>
            ) : null,
          )
        }
      </Pager>
    </>
  )
}

// `passages` as the page under it asks, so the two are one request.
function TopBar({ id, passages }: { id: string; passages: boolean }) {
  const confirm = useConfirm()
  const { data: item, isPlaceholderData } = useItem(id, passages)
  const { remove } = useItemActions(id)
  // The trash came to the server with the piles; before that a delete is for good.
  // Asked once it has answered: it is asked only once a connection (data.ts).
  const trash = useHasPiles(!!item && !isPlaceholderData)
  if (!item) return <Bar />
  return (
    <Bar title={sourceLabel(item)}>
      <IconButton
        icon="trash"
        size={20}
        label="Delete"
        onPress={() =>
          confirm({
            title: 'Delete this?',
            body: `It goes from your library on every device. ${trash ? 'You can restore it on the web for 30 days.' : 'This cannot be undone.'}`,
            confirm: 'Delete',
            onConfirm: () => remove.mutate(undefined, { onSuccess: () => router.back() }),
          })
        }
      />
    </Bar>
  )
}

function Save({ id, focused, cited }: { id: string; focused: boolean; cited: Cite | null }) {
  const insets = useSafeAreaInsets()
  const confirm = useConfirm()
  const say = useNotice()
  const { data: item, error, refetch, isPlaceholderData } = useItem(id, !!cited)
  const { update, slides, transcribe, removeFind } = useItemActions(id)
  const spaces = useSpaces().data ?? []
  const [sheet, setSheet] = useState<Sheet>(null)
  const jump = useJump()

  // Its own request, as reading an item does not count as opening it. Nothing
  // is said when it fails, as it does on a server from before it was recorded.
  const { api, at } = useAccount()
  useEffect(() => {
    // One only seen going past was not opened.
    if (!focused) return
    api.markOpened(id).catch(() => {})
    silence(id)
    // `api` is a new object each render: with it here, every render was an opening.
  }, [id, focused])

  // Only its own: a slow save can finish after another sheet was opened.
  const closed = (which: Sheet) => setSheet(up => (up === which ? null : up))

  // A carousel's other pictures are fetched the first time it is opened.
  const post =
    focused && !!item && !isPlaceholderData && /instagram\.com\/p\//i.test(item.url ?? '') && !item.slides.length
  const { mutate: loadSlides, isIdle } = slides
  useEffect(() => {
    if (post && isIdle) loadSlides()
  }, [post, isIdle, loadSlides])

  // Gone, or its id now another's words: the save opens at the top.
  const found = cited && item ? citedPassage(item.passages, cited, item) : null
  const mark = found?.mark ?? null
  const start = mark?.start
  useEffect(() => {
    if (start !== undefined) jump.open(start)
    // `jump` is a new object each render: with it here, every render scrolled back.
  }, [start])

  // A citation into a transcript opens the moment, and starts nothing.
  const player = useRef<PlayerHandle>(null)
  const [now, setNow] = useState<number | null>(null)
  const { audio } = item ?? {}
  const transcript = item?.textSource === 'transcript' ? item.text : null
  const moment = transcript && start !== undefined ? timeAt(transcript, start) : null
  useEffect(() => {
    if (moment !== null) player.current?.seek(moment)
  }, [moment])
  const video = item && youtubeVideoId(item.url ?? '')
  const play = useCallback((seconds: number) => player.current?.seek(seconds, true), [])

  if (!item)
    return error ? (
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
    )

  // On this server a recording needs the key; an episode's own host must not have it.
  const src = audio?.src
  const source = src ? (at && pictureSource(at, src)) || (/^https:/.test(src) ? { uri: src } : null) : null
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
  // Your highlights are yours too: they go wherever your note goes.
  const yours = (
    <>
      {yourNote}
      <Highlights highlights={item.highlights ?? []} source={item.textSource} text={item.text} onJump={jump.to} />
    </>
  )
  return (
    <>
      {video ? (
        <Video
          key={video}
          id={video}
          thumb={item.thumb}
          title={item.title}
          focused={focused}
          // The second, not each part of one: the save is drawn again for it.
          onTime={seconds => setNow(Math.floor(seconds))}
          ref={player}
        />
      ) : null}
      <ScrollView
        ref={jump.scroll}
        contentContainerStyle={{ paddingBottom: (source ? 0 : insets.bottom) + 32 }}
        showsVerticalScrollIndicator={false}
      >
        {video ? null : <Pictures item={item} />}
        <View ref={jump.column} onLayout={jump.onLayout} style={{ padding: PAGE, gap: 20 }}>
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
          {/* Only from a server that keeps an answer to one save: an older one says
              nothing of audio, and would answer from the whole library. */}
          {audio && item.text?.trim() ? (
            <Button
              tone="line"
              label="Ask about this"
              onPress={() => router.push({ pathname: '/chat/[id]', params: { id: 'new', item: id } })}
            />
          ) : null}
          {audio ? <TranscriptState audio={audio} ask={transcribe} /> : null}
          {found && !mark ? <CitedWords text={found.passage.text} /> : null}
          {/* Not off a card still loading: what arrives would put the find back. */}
          <FoundLists finds={item.found} onRemove={isPlaceholderData ? undefined : removeFind} />
          {/* Your note leads and the gist sits under it; with none, the gist leads. */}
          {item.note ? yours : null}
          <Words
            item={item}
            loading={isPlaceholderData}
            failed={!!error}
            place={jump.place}
            cited={mark}
            now={now}
            onPlay={play}
          />
          {item.note ? null : yours}

          {audio && focused ? <AskItem id={id} /> : null}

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
      {source ? (
        <Player
          id={id}
          source={source}
          title={item.title}
          length={audio?.seconds ?? null}
          focused={focused}
          read={!!transcript}
          onTime={setNow}
          ref={player}
        />
      ) : null}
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

function Pictures({ item }: { item: Shown }) {
  const { width, height } = useWindowDimensions()
  const [page, setPage] = useState(0)
  if (item.slides.length > 1) {
    const tall = Math.min(width / (item.thumbRatio ?? 0.8), height * 0.7)
    return (
      <View>
        {/* One the swipe between saves knows of, or it would turn those instead. */}
        <GestureScrollView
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
        </GestureScrollView>
        <Text variant="label" tone="mute" style={{ textAlign: 'center', paddingTop: 10 }}>
          {page + 1} / {item.slides.length}
        </Text>
      </View>
    )
  }
  const path = item.type === 'image' ? (item.file ?? item.thumb) : item.thumb
  if (!path) return null
  // The cap is on a box around the picture: on the picture itself it kept the
  // shape by giving up width, and a Reel had a gap down its right side. A cover
  // loses its edges to keep the title on screen; your own image is shown whole.
  return (
    <View
      style={{
        maxHeight: item.type === 'image' ? undefined : height * 0.7,
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <Picture path={path} ratio={item.thumbRatio} fit="contain" alt={item.title} />
    </View>
  )
}

function Open({ item }: { item: Shown }) {
  const { at, isCurrent } = useAccount()
  const say = useNotice()
  const [busy, setBusy] = useState(false)
  const { url, file } = item
  if (url)
    return (
      <Button
        icon={brandOf(item) ?? 'open'}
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
      // It landed after the old library was forgotten.
      if (!isCurrent()) return copy.delete()
      if (!(await openFile(copy.uri))) say('Nothing on this phone opens a PDF')
    } catch {
      say("Couldn't download it. Check your connection")
    }
    setBusy(false)
  }
  return <Button icon="pdf" label="Open PDF" busy={busy} onPress={read} />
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
