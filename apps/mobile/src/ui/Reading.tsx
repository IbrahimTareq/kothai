// What a saved page or PDF reads as on the phone: the gist, its key points, its
// text with your highlights drawn in it, and the list of them. Highlights are
// made and removed on the web; here they are only shown.
import type { Item, ItemAudio, ItemDetail } from '@kothai/api'
import { highlightWords, type Mark, pdfParagraphs } from '@kothai/api/highlights'
import { isMarkdown, parseMarkdown } from '@kothai/api/markdown'
import { paragraphsOf, stamp } from '@kothai/api/transcript'
import { Fragment, memo, useMemo, useRef, type ComponentProps, type ComponentRef, type ReactNode } from 'react'
import { Pressable, Text as RNText, type ScrollView, useWindowDimensions, View } from 'react-native'
import { useColors } from '../theme'
import { Button } from './controls'
import { Markdown, Marked } from './Markdown'
import { Text } from './Text'

type Place = NonNullable<ComponentProps<typeof Markdown>['place']>
type Measured = NonNullable<Parameters<ReturnType<Place>>[0]>

// Takes the screen to a highlight's words. Measured against the column when
// tapped, not summed from each paragraph's own layout: a paragraph in a list or
// a quote only knows where it is inside that.
export function useJump() {
  const { height } = useWindowDimensions()
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const column = useRef<ComponentRef<typeof View>>(null)
  const top = useRef(0) // of the column, under the pictures
  const blocks = useRef(new Map<number, Measured>())
  const place: Place = at => node => {
    if (!node) return
    blocks.current.set(at, node)
    return () => {
      blocks.current.delete(at)
    }
  }
  // The block holding offset `start` is the last one starting at or before it.
  const to = (start: number) => {
    const at = Math.max(...[...blocks.current.keys()].filter(k => k <= start))
    const block = blocks.current.get(at)
    if (!block || !column.current) return
    block.measureLayout(column.current, (_x, y) =>
      scroll.current?.scrollTo({ y: Math.max(0, top.current + y - height / 3) }),
    )
  }
  // A citation's passage is drawn with the item, under pictures, and the
  // column's place may not be known yet when it is: measured then, it landed a
  // picture's height short. So until the column has laid out once it waits for
  // that, and after, it goes at once: left waiting on a column already laid
  // out, it went on the next layout instead, a tag or a refetch later, and
  // pulled the reader back to the passage.
  const laid = useRef(false)
  const waiting = useRef<number | null>(null)
  const open = (start: number) => {
    if (laid.current) to(start)
    else waiting.current = start
  }
  const onLayout = (e: { nativeEvent: { layout: { y: number } } }) => {
    top.current = e.nativeEvent.layout.y
    laid.current = true
    if (waiting.current !== null) to(waiting.current)
    waiting.current = null
  }
  return { scroll, column, onLayout, place, to, open }
}

// The words of a cited passage the screen draws nowhere else: the card's, the
// note, what a model saw in a picture, a reel's captions. Marked as in the text.
export function CitedWords({ text }: { text: string }) {
  const c = useColors()
  return (
    <Section title="Cited">
      <Text variant="reading" tone="dim" selectable>
        <RNText style={{ backgroundColor: c.highlight, textDecorationLine: 'underline' }}>{text}</RNText>
      </Text>
    </Section>
  )
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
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

// In the server's order: text order, then those whose words are gone.
export function Highlights({
  highlights,
  source,
  text,
  onJump,
}: {
  highlights: ItemDetail['highlights']
  source: ItemDetail['textSource'] | undefined
  text: string | null | undefined
  onJump: (start: number) => void
}) {
  const c = useColors()
  if (!highlights.length) return null
  const article = highlightWords(text ?? '')
  const rule = { borderLeftWidth: 2, borderLeftColor: c.line, paddingLeft: 14 }
  return (
    <Section title={`Highlights ${highlights.length}`}>
      {highlights.map(h => {
        const { id, quote, start } = h
        const words = (
          <Text key="quote" tone="dim" numberOfLines={2}>
            {/* An article's quote is stored as Markdown: as it is, brackets
                showed their backslashes and a link its address. Its words
                are read from the whole article: a quote is a raw slice, and
                half a link kept its "[" once the quote was parsed. */}
            {isMarkdown(source) ? article(h) : quote}
          </Text>
        )
        // The page was fetched again and the words went: listed, going nowhere.
        return start === null ? (
          <View key={id} style={rule}>
            {words}
            <Text variant="meta" tone="mute">
              No longer in the saved copy
            </Text>
          </View>
        ) : (
          <Pressable key={id} accessibilityRole="button" onPress={() => onJump(start)} style={rule}>
            {words}
          </Pressable>
        )
      })}
    </Section>
  )
}

// What was said, each stretch of it under its time, which plays it. The words are
// placed as an article's are, by where they stand in the stored text. Memoised:
// the screen draws again each second an episode plays.
export const Transcript = memo(function Transcript({
  text,
  marks,
  now,
  place,
  onPlay,
}: {
  text: string
  marks: Mark[]
  now: number | null // the second being played
  place: Place
  onPlay: (seconds: number) => void
}) {
  const c = useColors()
  const times = useMemo(() => paragraphsOf(text), [text])
  const blocks = useMemo(() => parseMarkdown(text), [text])
  const current = now === null ? undefined : times.filter(t => t.seconds <= now).pop()
  return (
    <View style={{ gap: 14 }}>
      {blocks.map((b, i) => {
        if (b.kind !== 'p') return null // nothing else is ever written in one
        const [first] = b.spans
        const time = first?.kind === 'text' ? times.find(t => t.at === first.at) : undefined
        const said = time ? stamp(time.seconds) : ''
        const skip = time ? said.length + 1 : 0 // the time, and the space after it
        const words = b.spans.map((s, j) =>
          s.kind === 'text' ? (
            <Marked key={j} text={j ? s.text : s.text.slice(skip)} at={j ? s.at : s.at + skip} marks={marks} />
          ) : null,
        )
        const clock = said.slice(1, -1)
        const on = time !== undefined && time === current
        return (
          <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
            {time ? (
              <Pressable
                onPress={() => onPlay(time.seconds)}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Play from ${clock}`}
                accessibilityState={{ selected: on }}
                style={{ width: 52, paddingTop: 5 }}
              >
                <Text variant="label" style={{ color: on ? c.ink : c.mute }}>
                  {clock}
                </Text>
              </Pressable>
            ) : null}
            <Text
              variant="reading"
              tone="dim"
              selectable
              style={{ flex: 1 }}
              ref={first?.kind === 'text' ? place(first.at) : undefined}
            >
              {words}
            </Text>
          </View>
        )
      })}
    </View>
  )
})

const price = (usd: number | null) => (usd === null ? '' : ` (about $${usd.toFixed(2)})`)

// How far an episode's transcript is. Nothing for one that is done, unless there
// is something to say of it.
export function TranscriptState({
  audio,
  ask,
}: {
  audio: ItemAudio
  ask: { mutate: () => void; isPending: boolean; error: Error | null }
}) {
  const { state, note, costUsd } = audio
  const said =
    note ??
    (state === 'waiting'
      ? 'Transcribing…'
      : state === 'off'
        ? 'Connect a speech model in Settings to get a transcript.'
        : state === 'failed'
          ? "This couldn't be transcribed."
          : null)
  const waits = state === 'ask' || state === 'failed'
  if (!said && !waits) return null
  return (
    <View style={{ gap: 12 }}>
      {said ? <Text tone="mute">{said}</Text> : null}
      {waits ? (
        <Button
          tone="line"
          label={`${state === 'ask' ? 'Transcribe' : 'Try again'}${price(costUsd)}`}
          busy={ask.isPending}
          onPress={() => ask.mutate()}
        />
      ) : null}
      {ask.error ? <Text tone="danger">{ask.error.message}</Text> : null}
    </View>
  )
}

export function Words({
  item,
  loading,
  failed,
  place,
  cited,
  now,
  onPlay,
}: {
  item: Item & Partial<ItemDetail>
  loading: boolean
  failed: boolean
  place: Place
  cited: Mark | null // the passage a citation opened, where it is in the text
  now: number | null // the second of it being played
  onPlay: (seconds: number) => void
}) {
  const lede = item.summary || item.siteText
  // The reader's own first: where the two meet, theirs is what shows.
  const marks = (item.highlights ?? []).flatMap(({ id, start, end }) =>
    start === null || end === null ? [] : [{ id, start, end }],
  )
  if (cited) marks.push(cited)
  return (
    <>
      {lede ? (
        <Text variant="reading" tone="dim" selectable>
          {lede}
        </Text>
      ) : null}
      {item.points?.length ? (
        <View style={{ gap: 8 }}>
          {item.points.map((point, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
              <Text variant="reading" tone="mute" style={{ minWidth: 14 }}>
                •
              </Text>
              <Text variant="reading" tone="dim" selectable style={{ flex: 1 }}>
                {point}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {item.problem ? <Text tone="mute">{item.problem}</Text> : null}
      {item.textSource === 'transcript' && item.text ? (
        <Transcript text={item.text} marks={marks} now={now} place={place} onPlay={onPlay} />
      ) : isMarkdown(item.textSource) && item.text ? (
        <Markdown text={item.text} marks={marks} place={place} />
      ) : null}
      {item.textSource === 'file' && item.text
        ? pdfParagraphs(item.text).map((p, i, all) => (
            <Fragment key={p.at}>
              {/* No page on a PDF read before pages were kept: no marker at all,
                  rather than a "Page 1" that would be wrong for most of it. */}
              {p.page !== null && p.page !== all[i - 1]?.page ? (
                <Text variant="meta" tone="mute">{`Page ${p.page}`}</Text>
              ) : null}
              <Text variant="reading" tone="dim" selectable ref={place(p.at)}>
                <Marked text={p.text} at={p.at} marks={marks} />
              </Text>
            </Fragment>
          ))
        : null}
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
