import type { Item, ItemDetail } from '@kothai/api'
import { citedPassage, type Mark } from '@kothai/api/highlights'
import { paragraphsOf, timeAt } from '@kothai/api/transcript'
import { youtubeVideoId } from '@kothai/api/youtube'
import { useQueryClient } from '@tanstack/react-query'
import { Directory, File, Paths } from 'expo-file-system'
import { Stack, useLocalSearchParams } from 'expo-router'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { BackHandler, Linking, Pressable, ScrollView, useWindowDimensions, View } from 'react-native'
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { openFile } from '../../../modules/kothai-share'
import { useAccount } from '../../lib/account'
import { useBeside, useItem, useItemActions } from '../../lib/data'
import { pictureSource } from '../../lib/picture'
import { fileName } from '../../lib/plain'
import { passagesOf, saidAt } from '../../lib/said'
import { reelPlayer } from '../../lib/video'
import { brandOf, hostOf, isMediaFirst, opensIn, sourceLabel } from '../../lib/source'
import { when } from '../../lib/when'
import { PAGE, useColors } from '../../theme'
import { AskItem } from '../../ui/AskItem'
import { AskPill } from '../../ui/AskPill'
import { Delete, InSpaces } from '../../ui/Filed'
import { Fold } from '../../ui/Fold'
import { FoundLists } from '../../ui/Found'
import { Button, Message } from '../../ui/controls'
import { Bar } from '../../ui/Header'
import { Icon } from '../../ui/Icon'
import { Markdown } from '../../ui/Markdown'
import { NoteSheet } from '../../ui/NoteSheet'
import { useNotice } from '../../ui/Notice'
import { Page, Pager } from '../../ui/Pager'
import { Picture } from '../../ui/Picture'
import { PullAgain } from '../../ui/PullAgain'
import { Player, type PlayerHandle, silence } from '../../ui/Player'
import { Reel } from '../../ui/Reel'
import {
  CitedWords,
  Highlights,
  marksOf,
  Points,
  Section,
  Transcript,
  TranscriptState,
  useJump,
  Words,
} from '../../ui/Reading'
import { Skeleton } from '../../ui/Skeleton'
import { Tags } from '../../ui/Tags'
import { Text } from '../../ui/Text'
import { Video } from '../../ui/Video'
import { Working } from '../../ui/Working'

type Shown = Item & Partial<ItemDetail>
type Cite = { id: number; text: string | null }

// The save that was tapped, and a swipe away the ones beside it in that list.
// Opened from a citation, at the passage it names (`passage`), which must
// still hold the words the answer was given (`words`; a link with none trusts
// the id). The saves beside it open at the top, and so does it once swiped
// away from: kept, coming back to it scrolled to the passage again.
export default function ItemScreen() {
  const opened = useLocalSearchParams<{ id: string; list?: string; passage?: string; words?: string; note?: string }>()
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
  // Its transcript, over the short card. Not a screen of its own: what plays
  // would have to be loaded again there, and would stop on the way back.
  const [reading, setReading] = useState(false)
  useEffect(() => {
    if (!reading) return
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      setReading(false)
      return true
    })
    return () => back.remove()
  }, [reading])
  return (
    <>
      {/* On iOS 26 a swipe right anywhere goes back, which is also the save before. */}
      <Stack.Screen options={{ fullScreenGestureEnabled: at === 0 && !reading, gestureEnabled: !reading }} />
      <TopBar id={id} passages={!!cite} onBack={reading ? () => setReading(false) : undefined} />
      <Pager
        count={reading ? 1 : ids.length}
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
                <Save
                  id={i}
                  focused={page === at}
                  cited={i === opened.id ? cite : null}
                  writing={i === opened.id && !!opened.note}
                  reading={reading && page === at}
                  onRead={() => setReading(true)}
                />
              </Page>
            ) : null,
          )
        }
      </Pager>
    </>
  )
}

// `passages` as the page under it asks, so the two are one request. `onBack`:
// from its transcript to its card.
function TopBar({ id, passages, onBack }: { id: string; passages: boolean; onBack?: () => void }) {
  const { data: item, isPlaceholderData } = useItem(id, passages)
  if (onBack) return <Bar title="Transcript" onBack={onBack} />
  // A link says where it is from over its title.
  return (
    <Bar title={!item || item.url ? undefined : sourceLabel(item)}>
      {item ? <Delete key={id} id={id} loaded={!isPlaceholderData} /> : null}
    </Bar>
  )
}

const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`
const ASK: Partial<Record<Item['type'], string>> = { video: 'Ask about this video', audio: 'Ask about this episode' }

function Save({
  id,
  focused,
  cited,
  writing,
  reading,
  onRead,
}: {
  id: string
  focused: boolean
  cited: Cite | null
  writing: boolean // opened to add a note, from the share screen
  reading: boolean // its transcript, not its card
  onRead: () => void
}) {
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const { data: item, error, refetch, isPlaceholderData } = useItem(id, !!cited)
  const { update, slides, transcribe, look, reread, removeFind } = useItemActions(id)
  const [noting, setNoting] = useState(writing)
  const jump = useJump()

  // Its own request, as reading an item does not count as opening it. Nothing
  // is said when it fails, as it does on a server from before it was recorded.
  const { api, at } = useAccount()
  const client = useQueryClient()
  useEffect(() => {
    // One only seen going past was not opened.
    if (!focused) return
    api
      .markOpened(id)
      // An old save, being read now: `pending` on it is what asks until it has been.
      .then(({ reading }) => {
        if (reading) client.invalidateQueries({ queryKey: ['item', id] })
      })
      .catch(() => {})
    silence(id)
    // `api` is a new object each render: with it here, every render was an opening.
  }, [id, focused])

  // A carousel's other pictures are fetched the first time it is opened.
  const post =
    focused && !!item && !isPlaceholderData && /instagram\.com\/p\//i.test(item.url ?? '') && !item.slides.length
  const { mutate: loadSlides, isIdle } = slides
  useEffect(() => {
    if (post && isIdle) loadSlides()
  }, [post, isIdle, loadSlides])

  const { audio } = item ?? {}
  const transcript = item?.textSource === 'transcript' ? item.text : null
  // Where its transcript opens: a cited passage, a highlight, or its start.
  const [from, setFrom] = useState<number | null>(null)

  // Gone, or its id now another's words: the save opens at the top.
  const found = cited && item ? citedPassage(item.passages, cited, item) : null
  const mark = found?.mark ?? null
  const start = mark?.start
  useEffect(() => {
    if (start === undefined) return
    if (transcript) {
      setFrom(start)
      onRead()
    } else jump.open(start)
    // `jump` and `onRead` are new each render: with them here, every render
    // scrolled back.
  }, [start, !!transcript])

  // A citation into a transcript opens the moment, and starts nothing.
  const player = useRef<PlayerHandle>(null)
  const [now, setNow] = useState<number | null>(null)
  const moment = transcript && start !== undefined ? timeAt(transcript, start) : null
  useEffect(() => {
    if (moment !== null) player.current?.seek(moment)
  }, [moment])
  const video = item && youtubeVideoId(item.url ?? '')
  const play = useCallback((seconds: number) => player.current?.seek(seconds, true), [])
  const marks = useMemo(() => marksOf(item?.highlights, mark), [item?.highlights, mark?.start, mark?.end])

  // The video goes up with the card, and stays in sight once it plays or its
  // transcript is read. Drawn over the page and moved: put in the list and taken
  // out of it, it would be loaded again.
  const scrolled = useSharedValue(0)
  const pinned = reading || now !== null
  const videoAt = useAnimatedStyle(() => ({ transform: [{ translateY: pinned ? 0 : -Math.max(0, scrolled.get()) }] }))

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
  const yourNote = (
    <Section title={item.type === 'note' ? undefined : 'Your note'}>
      <Pressable
        onPress={() => setNoting(true)}
        accessibilityRole="button"
        accessibilityLabel={item.note ? 'Edit note' : 'Add a note'}
      >
        {note ? <Markdown text={note} /> : <Text tone="mute">{item.note ? 'Edit' : 'Add a note'}</Text>}
      </Pressable>
    </Section>
  )
  const lede = item.summary || item.siteText
  // A PDF whose pages are pictures takes a while, and has nothing to show until then.
  const unreadPdf = item.type === 'pdf' && item.pending && !item.fetched
  // The one thing it is waiting on. A transcript says so in its own place.
  const doing = slides.isPending
    ? 'Getting the rest of its pictures'
    : !item.pending || audio?.state === 'waiting'
      ? null
      : unreadPdf
        ? 'Reading its pages'
        : item.fetched && item.unread
          ? 'Looking for places and links'
          : 'Reading it'
  const reel = item.thumb && item.slides.length < 2 ? reelPlayer(item.url, item.type) : null
  const top = video ? (width * 9) / 16 : 0
  // Only from a server that keeps an answer to one save: an older one says
  // nothing of audio, and would answer from the whole library.
  const asks = !!audio && !!item.text?.trim()
  return (
    <>
      <View style={{ flex: 1, overflow: 'hidden' }}>
        <PullAgain
          on={focused && !reading && !isPlaceholderData && !item.pending}
          scrolled={scrolled}
          onAgain={reread.mutate}
        >
          {(pan, hold) => (
            <>
              {reading && transcript ? (
                <Said text={transcript} from={from} marks={marks} now={now} top={top} onPlay={play} />
              ) : (
                <GestureScrollView
                  ref={node => {
                    jump.scroll.current = node
                    hold(node)
                  }}
                  simultaneousWith={pan}
                  // Its top is pulled, not stretched.
                  bounces={false}
                  overScrollMode="never"
                  contentContainerStyle={{ paddingTop: top, paddingBottom: (source || asks ? 0 : insets.bottom) + 32 }}
                  showsVerticalScrollIndicator={false}
                  scrollEventThrottle={16}
                  onScroll={e => scrolled.set(e.nativeEvent.contentOffset.y)}
                >
                  {video ? null : reel ? (
                    <Reel player={reel} title={item.title} focused={focused}>
                      <Pictures item={item} />
                    </Reel>
                  ) : (
                    <Pictures item={item} />
                  )}
                  <View ref={jump.column} onLayout={jump.onLayout} style={{ padding: PAGE, gap: 20 }}>
                    {doing ? <Working on={doing} /> : null}
                    <View style={{ gap: 8 }}>
                      <From item={item} />
                      {item.type === 'image' || (item.type === 'note' && !item.title) ? null : (
                        <Text variant={isMediaFirst(item) ? 'title' : 'display'} accessibilityRole="header" selectable>
                          {item.title || sourceLabel(item)}
                        </Text>
                      )}
                    </View>
                    {/* Your own words lead, and the gist sits under them. */}
                    {item.note || item.type === 'note' ? yourNote : null}
                    {lede ? (
                      <Text variant="reading" tone="dim" selectable>
                        {lede}
                      </Text>
                    ) : null}
                    <Tags tags={item.tags} onSave={tags => update.mutateAsync({ tags })} />
                    <OpenPdf item={item} />
                    {found && !mark ? <CitedWords text={found.passage.text} /> : null}
                    {audio ? <TranscriptState audio={audio} ask={transcribe} /> : null}
                    <View>
                      {item.points?.length ? (
                        <Fold title="Key points" detail={String(item.points.length)}>
                          <Points points={item.points} />
                        </Fold>
                      ) : null}
                      {transcript ? (
                        <Fold
                          title="Transcript"
                          detail={minutes(audio?.seconds ?? paragraphsOf(transcript).at(-1)?.seconds ?? 0)}
                          onPress={() => {
                            setFrom(null)
                            onRead()
                          }}
                        />
                      ) : null}
                      {/* Not off a card still loading: what arrives would put the find back. */}
                      <FoundLists
                        finds={item.found}
                        folded={!!transcript}
                        onRemove={isPlaceholderData ? undefined : removeFind}
                      />
                      {/* An old save is read when it is opened. Its video, a download and a
                    longer read, is only gone and seen when asked. */}
                      {item.unread ? (
                        <Fold
                          title={item.glanced ? 'More in the video itself' : 'Links and places in it'}
                          detail={item.pending || look.isPending ? 'Looking…' : 'Look'}
                          onPress={() => item.pending || look.isPending || look.mutate()}
                        />
                      ) : null}
                      <Highlights
                        highlights={item.highlights ?? []}
                        source={item.textSource}
                        text={item.text}
                        onJump={at => {
                          if (!transcript) return jump.to(at)
                          setFrom(at)
                          onRead()
                        }}
                      />
                      {audio && focused ? <AskItem id={id} /> : null}
                      <InSpaces id={id} />
                      {item.note || item.type === 'note' ? null : (
                        <Fold title="Your note" detail="Add" onPress={() => setNoting(true)} />
                      )}
                    </View>
                    {unreadPdf ? <Unread /> : null}
                    <Words item={item} loading={isPlaceholderData} failed={!!error} place={jump.place} cited={mark} />
                  </View>
                </GestureScrollView>
              )}
              {video ? (
                <Animated.View style={[{ position: 'absolute', top: 0, left: 0, right: 0 }, videoAt]}>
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
                </Animated.View>
              ) : null}
            </>
          )}
        </PullAgain>
      </View>
      {asks ? <AskPill id={id} label={ASK[item.type] ?? 'Ask about this'} bottom={source ? 0 : insets.bottom} /> : null}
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
      <NoteSheet
        open={noting}
        note={item.note}
        onClose={() => setNoting(false)}
        onSave={note => update.mutateAsync({ note })}
      />
    </>
  )
}

// Where a PDF's words will be.
function Unread() {
  return (
    <View style={{ gap: 14 }}>
      <Text variant="meta" tone="mute">
        Scans and pages that are pictures take a little longer
      </Text>
      {(['100%', '92%', '97%', '60%'] as const).map(width => (
        <Skeleton key={width} height={14} width={width} />
      ))}
    </View>
  )
}

// What was said, under what plays it. `from`: where in it to begin reading. It
// goes along with what plays, until the reader scrolls: pulled back from there,
// nothing else in it could be read.
function Said({
  text,
  from,
  marks,
  now,
  top,
  onPlay,
}: {
  text: string
  from: number | null
  marks: Mark[]
  now: number | null
  top: number // the video's room
  onPlay: (seconds: number) => void
}) {
  const c = useColors()
  const jump = useJump()
  const passages = useMemo(() => passagesOf(text), [text])
  const current = saidAt(passages, now)
  const [along, setAlong] = useState(from === null)
  const goal = along && current ? current.at : null
  useEffect(() => {
    if (from !== null) jump.open(from)
    // `jump` is a new object each render: with it here, every render scrolled back.
  }, [from])
  useEffect(() => {
    if (goal !== null) jump.open(goal)
  }, [goal])
  const play = useCallback(
    (seconds: number) => {
      setAlong(true)
      onPlay(seconds)
    },
    [onPlay],
  )
  return (
    <View style={{ flex: 1, marginTop: top }}>
      <ScrollView
        ref={jump.scroll}
        contentContainerStyle={{ paddingBottom: 72 }}
        showsVerticalScrollIndicator={false}
        onScrollBeginDrag={() => setAlong(false)}
      >
        <View ref={jump.column} onLayout={jump.onLayout} style={{ paddingHorizontal: PAGE }}>
          <Transcript passages={passages} marks={marks} now={current} place={jump.place} onPlay={play} />
        </View>
      </ScrollView>
      {current && !along ? (
        <View style={{ position: 'absolute', bottom: 12, alignSelf: 'center' }}>
          <Button tone="line" label="Back to now" onPress={() => setAlong(true)} style={{ backgroundColor: c.raise }} />
        </View>
      ) : null}
    </View>
  )
}

// Which site it is from and when it was saved. A press opens it there.
function From({ item }: { item: Shown }) {
  const c = useColors()
  const say = useNotice()
  const { url } = item
  if (!url)
    return (
      <Text variant="label" tone="mute">
        {when(item.createdAt)}
      </Text>
    )
  return (
    <Pressable
      onPress={() => Linking.openURL(url).catch(() => say('Nothing on this phone opens that link'))}
      hitSlop={10}
      accessibilityRole="link"
      accessibilityLabel={`${hostOf(url)}, saved ${when(item.createdAt)}. Open ${opensIn(item)}`}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Icon name={brandOf(item) ?? 'link'} size={16} color={c.mute} />
      <Text variant="meta" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
        {`${hostOf(url)} · ${when(item.createdAt)}`}
      </Text>
      {/* That it opens there: nothing else on the card says so. */}
      <Icon name="open" size={12} color={c.mute} />
    </Pressable>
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

function OpenPdf({ item }: { item: Shown }) {
  const { at, isCurrent } = useAccount()
  const say = useNotice()
  const [busy, setBusy] = useState(false)
  const { file } = item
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
  return <Button tone="line" icon="pdf" label="Open PDF" busy={busy} onPress={read} />
}
