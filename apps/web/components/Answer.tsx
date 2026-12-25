// Answer.tsx — one of Ask's answers: its text with [n] citations as jump
// buttons, the saves it cites as tiles, and the ones it only searched as rows.
import { Fragment, useState, useRef, useEffect } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { ItemCard } from './Cards'
import { DidLine } from './DidLine'
import { Icon } from './icons'
import { CAT } from '../domain/categories'
import { renderBlocks } from './Markdown'
import { clockTime, relTime } from '../util/format'
import { citeTable } from '@kothai/api'
import { parseMarkdown, type Inline } from '@kothai/api/markdown'
import { writeClipboard } from '../util/clipboard'
import { sourceLabel } from '../domain/source'
import { routeToPath } from '../app/router'
import { Button } from '../ui/Button'
import { Tooltip } from '../ui/Tooltip'
import type { Citation, ThreadMsg, UIItem } from '../types'

// Opens a source: at the passage a citation's number names, or at the top.
type Jump = (item: UIItem, passage: Citation | null) => void

// A source, wherever the answer names it: a link to the save's own address, as
// a board card is (Cards.tsx), so it also opens in a new tab. A citation's
// number links to its passage there (spec decision 2).
function SourceLink({
  item,
  passage = null,
  onJump,
  ...rest
}: { item: UIItem; passage?: Citation | null; onJump: Jump } & ComponentProps<'a'>) {
  return (
    <a
      {...rest}
      href={routeToPath('all', item.id) + (passage === null ? '' : `?passage=${passage.id}`)}
      onClick={e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        onJump(item, passage)
      }}
    />
  )
}

// AI answer body: the lead text (with [n] citations turned into jump buttons),
// then rich previews of the notes the answer cites, then one line under it: the
// rest as "also considered", copy, and when. The sources wait for the last word.
// Drawn as they were cited, tiles pushed in under the sentence being read and
// "Sources searched" changed its name halfway through.
//
// A number names a passage, and an item can have several: its tile is drawn
// once, under the lowest of them, and opens the item itself.
//
// `sources`: not drawn when every answer is from the one save already open.
//
// `seeAll`: opens a search of the library, for the rest of the saves shown.
export function AiAnswer({
  m,
  jumpTo,
  seeAll,
  undoFiled,
  navigate,
  sources = true,
}: {
  m: ThreadMsg
  jumpTo: Jump
  seeAll?: (q: string) => void
  undoFiled?: (id: string) => Promise<void>
  navigate?: (nav: string) => void
  sources?: boolean
}) {
  const [showOthers, setShowOthers] = useState(false)
  const cited = m.cited || []
  const table = citeTable(cited)
  const nums = [...new Set([...(m.lead || '').matchAll(/\[(\d+)\]/g)].map(match => parseInt(match[1], 10)))]
  const featured: { n: number; item: UIItem }[] = []
  for (const n of nums.filter(n => table.has(n)).sort((a, b) => a - b)) {
    const { item } = table.get(n)!
    if (!featured.some(f => f.item.id === item.id)) featured.push({ n, item })
  }
  const featIds = new Set(featured.map(f => f.item.id))
  const others = m.show ? [] : cited.filter(c => !featIds.has(c.id))
  return (
    <>
      <div className={`ai-lead${m.streaming ? ' streaming' : ''}`}>{renderLead(m, jumpTo)}</div>
      {m.show?.did && undoFiled && navigate && <DidLine {...{ did: m.show.did, undoFiled, navigate }} />}
      {m.show && (
        <div className="shown">
          {cited.map(item => (
            <ItemCard key={item.id} item={item} onExpand={it => jumpTo(it, null)} />
          ))}
        </div>
      )}
      {!m.streaming && sources && featured.length > 0 && (
        <div className="preview-list">
          {featured.map(f => (
            <PreviewCard key={f.item.id} n={f.n} item={f.item} onJump={jumpTo} />
          ))}
        </div>
      )}
      {!m.streaming && (
        <div className="msg-foot">
          {m.stopped && <span className="msg-stopped-tag">Stopped</span>}
          {sources && others.length > 0 && (
            <Button size="xs" tone="ghost" onClick={() => setShowOthers(v => !v)} aria-expanded={showOthers}>
              <span className="also-caret">
                <Icon name="chevron" size={14} />
              </span>
              {featured.length > 0 ? 'Also considered' : 'Sources searched'}{' '}
              <span className="meta">{others.length}</span>
            </Button>
          )}
          {m.show?.all && seeAll && (
            <Button size="xs" tone="ghost" onClick={() => seeAll(m.show!.all!.q)}>
              See all {m.show.all.total}
            </Button>
          )}
          {!m.show && <CopyAnswer text={m.lead || ''} />}
          {m.ts ? <span className="msg-time meta">{clockTime(m.ts)}</span> : null}
        </div>
      )}
      {!m.streaming && showOthers && (
        <div className="cited-list">
          {others.map(c => (
            <CitedCard key={c.id} item={c} onJump={jumpTo} />
          ))}
        </div>
      )}
    </>
  )
}

// Copy the answer as the model wrote it — the Markdown source, not the
// rendered text, so a list pasted elsewhere is still a list.
function CopyAnswer({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    const ok = await writeClipboard(text)
    setState(ok ? 'done' : 'failed')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), ok ? 1600 : 2400)
  }
  const label = state === 'done' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : 'Copy'
  return (
    <Button
      size="xs"
      tone="ghost"
      className={`msg-copy${state === 'idle' ? '' : ` ${state}`}`}
      onClick={copy}
      aria-label={state === 'idle' ? 'Copy answer' : label}
    >
      <Icon name={state === 'done' ? 'check' : 'copy'} size={13} />
      <span>{label}</span>
    </Button>
  )
}

// Turn [n] citation markers in a text fragment into clickable jump buttons,
// each opening the passage it names (citeTable).
function linkifyCites(text: string, m: ThreadMsg, jumpTo: Jump, keyBase: string): ReactNode[] {
  const table = citeTable(m.cited || [])
  const out: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(/\[(\d+)\]/g)) {
    const n = parseInt(match[1], 10)
    const { item, passage } = table.get(n) ?? { item: null, passage: null }
    const end = match.index + match[0].length
    const before = text.slice(last, match.index)
    if (!item) {
      out.push(before, match[0])
      last = end
      continue
    }
    // Raised like a footnote, against the word it follows, and held to the stop
    // after it: a line could break on either side, and on a phone left a lone
    // "." on its own line.
    const stop = /^[.,;:!?)]*/.exec(text.slice(end))![0]
    out.push(
      before.replace(/ $/, ''),
      <span key={keyBase + match.index} className="cite">
        <Tooltip label={tileTitle(item)}>
          <SourceLink
            className="cite-ref meta"
            aria-label={`Source ${n}: ${tileTitle(item)}`}
            item={item}
            passage={passage && { id: passage.id, text: passage.text }}
            onJump={jumpTo}
          >
            {n}
          </SourceLink>
        </Tooltip>
        {stop}
      </span>,
    )
    last = end + stop.length
  }
  out.push(text.slice(last))
  return out
}

// The answer body. Models reply in light Markdown — bullet lists, a bold lead
// phrase, the odd fenced snippet — so the lead is parsed into blocks rather
// than dropped in as one raw string, which used to render the syntax itself
// and collapse every paragraph break. Citation linkification then runs over
// the text of each span, so an [n] keeps working wherever it lands.
function renderLead(m: ThreadMsg, jumpTo: Jump): ReactNode {
  return renderBlocks(parseMarkdown(m.lead || ''), (spans, key) => renderSpans(spans, m, jumpTo, key))
}

function renderSpans(spans: Inline[], m: ThreadMsg, jumpTo: Jump, keyBase: string): ReactNode[] {
  return spans.map((s, i) => {
    const k = `${keyBase}:${i}`
    if (s.kind === 'br') return <br key={k} />
    // A code span is verbatim by definition — no citations, no question echo.
    if (s.kind === 'code')
      return (
        <code key={k} className="ai-code">
          {s.text}
        </code>
      )
    if (s.kind === 'strong') return <strong key={k}>{renderSpans(s.spans, m, jumpTo, k)}</strong>
    if (s.kind === 'em') return <em key={k}>{renderSpans(s.spans, m, jumpTo, k)}</em>
    const inner = decorate(s.text, m, jumpTo, k)
    if (s.kind === 'link')
      return (
        <a key={k} href={s.href} target="_blank" rel="noopener noreferrer">
          {inner}
        </a>
      )
    return <Fragment key={k}>{inner}</Fragment>
  })
}

// One run of plain text: highlight the question where the model quotes it back,
// and turn every [n] into a jump button.
function decorate(text: string, m: ThreadMsg, jumpTo: Jump, keyBase: string): ReactNode[] {
  const q = m.q?.trim()
  if (q) {
    const parts = text.split(`“${q}”`)
    if (parts.length === 2)
      return [
        ...linkifyCites(parts[0], m, jumpTo, `${keyBase}a`),
        <Fragment key={`${keyBase}q`}>
          “<span className="q">{q}</span>”
        </Fragment>,
        ...linkifyCites(parts[1], m, jumpTo, `${keyBase}b`),
      ]
  }
  return linkifyCites(text, m, jumpTo, keyBase)
}

// ── Ask citation tiles ──────────────────────────────────────────────────────
// A tile under an answer is evidence, read inside a column of 13px prose — not
// an item on a wall of media. So it deliberately does NOT reuse the gallery
// card: that one branches five ways by type, which is why a row of them used to
// arrive as five different shapes at five different heights, each carrying a
// bordered type pill, a bracketed number and a timestamp stacked above the
// content. Here every type renders one shape — fixed media box, title, one meta
// line — so a grid lines up along the same edges however unlike the items are.

// The one line of small print under a tile: where it came from, or what it is
// when it came from nowhere, and when it was saved. It named both, and "Video ·
// YouTube" says one thing twice.
//
// Only a real origin is named. sourceLabel falls back to "Web", which on an
// item with no host is a fact about nothing.
function tileMeta(it: UIItem): string {
  const kind = CAT[it.type].label.replace(/s$/, '')
  return `${it.siteName || (it.url && it.host ? sourceLabel(it) : kind)} · ${relTime(it.ts)}`
}

function tileTitle(it: UIItem): string {
  return it.title || it.host || CAT[it.type].label.replace(/s$/, '')
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

function PreviewCard({ item, n, onJump }: { item: UIItem; n: number; onJump: Jump }) {
  const it = item
  const media = it.thumb
  // A link with no picture has its description in the slot the media would
  // occupy — the tile keeps its footprint instead of collapsing.
  const excerpt = !media ? (it.summary || it.note || '').trim() : ''
  const title = tileTitle(it)
  // An excerpt that opens with the title would print the same sentence on the
  // tile twice. The excerpt is the fuller of the two, so it is the one that
  // stays.
  const titled = !(excerpt && norm(excerpt).startsWith(norm(title)))
  return (
    <SourceLink className="tile" item={it} onJump={onJump}>
      <div className={`tile-media${media || !excerpt ? '' : ' quote'}`}>
        {media ? (
          // The glyph sits under the picture, which covers it — so a thumbnail
          // whose file has gone missing falls back to the same flat field a
          // tile without one gets, instead of a broken-image box.
          <>
            <Icon name={CAT[it.type].glyph} size={20} />
            <img
              src={media}
              alt=""
              loading="lazy"
              onError={e => {
                e.currentTarget.style.display = 'none'
              }}
            />
            {it.type === 'video' && (
              <span className="tile-play">
                <Icon name="play" size={12} />
              </span>
            )}
          </>
        ) : excerpt ? (
          <p className="tile-excerpt">{excerpt}</p>
        ) : (
          <Icon name={CAT[it.type].glyph} size={20} />
        )}
        {/* Pinned to the picture's top-left, the way a plate number sits on a
            figure. In the caption it competed with the title for the first
            line; up here it is the first thing read on the tile and the
            caption is left to the words. */}
        <span className="tile-plate meta">{n}</span>
      </div>
      <div className="tile-cap">
        {titled && <span className="tile-title">{title}</span>}
        {/* The excerpt stands in for a picture, so a tile with one had no gist. */}
        {media && it.summary && <span className="tile-gist">{it.summary}</span>}
        <span className="tile-meta">{tileMeta(it)}</span>
      </div>
    </SourceLink>
  )
}

// The compact row for sources the answer searched but did not quote. Same
// information as the tile, one line high — and no longer led by the item's raw
// UUID, which was the widest thing on the row and the least readable.
function CitedCard({ item, onJump }: { item: UIItem; onJump: Jump }) {
  const it = item
  return (
    <SourceLink className="cited" item={it} onJump={onJump}>
      <span className="cited-icon" data-type={it.type}>
        <Icon name={CAT[it.type].glyph} size={14} />
      </span>
      <span className="cited-title">{tileTitle(it)}</span>
      <span className="cited-meta">{tileMeta(it)}</span>
    </SourceLink>
  )
}
