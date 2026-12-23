// Answer.tsx — one of Ask's answers: its text with [n] citations as jump
// buttons, the saves it cites as tiles, and the ones it only searched as rows.
import { Fragment, useState, useRef, useEffect } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { Icon, CAT } from './icons'
import { renderBlocks } from './Markdown'
import { clockTime, relTime } from '../util/format'
import { parseMarkdown, type Inline } from '@kothai/api/markdown'
import { writeClipboard } from '../util/clipboard'
import { sourceLabel } from '../domain/source'
import { routeToPath } from '../app/router'
import { Button } from '../ui/Button'
import type { ThreadMsg, UIItem } from '../types'

// A source, wherever the answer names it: a link to the save's own address, as
// a board card is (Cards.tsx), so it also opens in a new tab.
function SourceLink({ item, onJump, ...rest }: { item: UIItem; onJump: (item: UIItem) => void } & ComponentProps<'a'>) {
  return (
    <a
      {...rest}
      href={routeToPath('all', item.id)}
      onClick={e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        onJump(item)
      }}
    />
  )
}

// AI answer body: the lead text (with [n] citations turned into jump buttons),
// then rich previews of the notes the answer cites, then the rest as "also
// considered".
export function AiAnswer({ m, jumpTo }: { m: ThreadMsg; jumpTo: (item: UIItem) => void }) {
  const [showOthers, setShowOthers] = useState(false)
  const cited = m.cited || []
  const seen = new Set<number>()
  const nums: number[] = []
  for (const match of (m.lead || '').matchAll(/\[(\d+)\]/g)) {
    const n = parseInt(match[1], 10)
    if (n >= 1 && n <= cited.length && !seen.has(n)) {
      seen.add(n)
      nums.push(n)
    }
  }
  const featured = nums.map(n => ({ n, item: cited[n - 1] }))
  const featIds = new Set(featured.map(f => f.item.id))
  const others = cited.filter(c => !featIds.has(c.id))
  return (
    <>
      <div className={`ai-lead${m.streaming ? ' streaming' : ''}`}>{renderLead(m, jumpTo)}</div>
      {featured.length > 0 && (
        <div className="preview-list">
          {featured.map(f => (
            <PreviewCard key={f.item.id} n={f.n} item={f.item} onJump={jumpTo} />
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className="also">
          <Button size="xs" tone="ghost" onClick={() => setShowOthers(v => !v)} aria-expanded={showOthers}>
            <span className={`also-caret${showOthers ? ' open' : ''}`}></span>
            {featured.length > 0 ? 'Also considered' : 'Sources searched'}{' '}
            <span className="also-count meta">{others.length}</span>
          </Button>
          {showOthers && (
            <div className="cited-list">
              {others.map(c => (
                <CitedCard key={c.id} item={c} onJump={jumpTo} />
              ))}
            </div>
          )}
        </div>
      )}
      {/* Nothing to stamp or copy until the answer has stopped moving. */}
      {!m.streaming && (
        <div className="msg-foot">
          {m.stopped && <span className="msg-stopped-tag">Stopped</span>}
          <CopyAnswer text={m.lead || ''} />
          {m.ts ? <span className="msg-time meta">{clockTime(m.ts)}</span> : null}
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
  const label = state === 'done' ? 'Copied' : state === 'failed' ? "Couldn't copy" : 'Copy'
  return (
    <Button
      size="xs"
      tone="ghost"
      className={`msg-copy${state === 'idle' ? '' : ` ${state}`}`}
      onClick={copy}
      aria-label={state === 'idle' ? 'Copy answer' : label}
      title={label}
    >
      <Icon name={state === 'done' ? 'check' : 'copy'} size={13} />
      <span>{label}</span>
    </Button>
  )
}

// Turn [n] citation markers in a text fragment into clickable jump buttons.
function linkifyCites(text: string, m: ThreadMsg, jumpTo: (item: UIItem) => void, keyBase: string): ReactNode[] {
  const cited = m.cited || []
  const out: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(/\[(\d+)\]/g)) {
    const n = parseInt(match[1], 10)
    const item = n >= 1 && n <= cited.length ? cited[n - 1] : null
    const end = match.index + match[0].length
    const before = text.slice(last, match.index)
    if (!item) {
      out.push(before, match[0])
      last = end
      continue
    }
    // Held to the word before it and the stop after it: a line could break on
    // either side of the chip, and on a phone left a lone "." on its own line.
    const stop = /^[.,;:!?)]*/.exec(text.slice(end))![0]
    out.push(
      before.replace(/ $/, '\u00a0'),
      <span key={keyBase + match.index} className="cite">
        <SourceLink
          className="cite-ref meta"
          title={item.title || 'Show note'}
          aria-label={`Source ${n}: ${item.title || item.host || 'note'}`}
          item={item}
          onJump={jumpTo}
        >
          {n}
        </SourceLink>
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
function renderLead(m: ThreadMsg, jumpTo: (item: UIItem) => void): ReactNode {
  return renderBlocks(parseMarkdown(m.lead || ''), (spans, key) => renderSpans(spans, m, jumpTo, key))
}

function renderSpans(spans: Inline[], m: ThreadMsg, jumpTo: (item: UIItem) => void, keyBase: string): ReactNode[] {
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
function decorate(text: string, m: ThreadMsg, jumpTo: (item: UIItem) => void, keyBase: string): ReactNode[] {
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

// The one line of small print under a tile: what it is, where it came from,
// when it was saved. Replaces the badge/number/timestamp header row.
//
// Only a real origin is named. sourceLabel falls back to "Web", which on an
// item with no host is a fact about nothing — and at this width a word of
// filler is what pushes the date off the end of the line.
function tileMeta(it: UIItem): string {
  const kind = CAT[it.type].label.replace(/s$/, '')
  const from = it.siteName || (it.host ? sourceLabel(it) : null)
  return [kind, from, relTime(it.ts)].filter(Boolean).join(' · ')
}

function tileTitle(it: UIItem): string {
  return it.title || it.host || CAT[it.type].label.replace(/s$/, '')
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

function PreviewCard({ item, n, onJump }: { item: UIItem; n: number; onJump: (item: UIItem) => void }) {
  const it = item
  const media = it.thumb
  // A link with no picture has its description in the slot the media would
  // occupy — the tile keeps its footprint instead of collapsing.
  const excerpt = !media ? (it.note || it.summary || '').trim() : ''
  const title = tileTitle(it)
  // An excerpt that opens with the title would print the same sentence on the
  // tile twice. The excerpt is the fuller of the two, so it is the one that
  // stays.
  const titled = !(excerpt && norm(excerpt).startsWith(norm(title)))
  const jump = () => onJump(it)
  return (
    <article
      className={`tile ask-tile type-${it.type}`}
      tabIndex={0}
      role="button"
      title="Open in vault"
      onClick={jump}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          jump()
        }
      }}
    >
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
    </article>
  )
}

// The compact row for sources the answer searched but did not quote. Same
// information as the tile, one line high — and no longer led by the item's raw
// UUID, which was the widest thing on the row and the least readable.
function CitedCard({ item, onJump }: { item: UIItem; onJump: (item: UIItem) => void }) {
  const it = item
  return (
    <SourceLink className="cited" item={it} onJump={onJump}>
      <span className="cited-icon" data-type={it.type}>
        <Icon name={CAT[it.type].glyph} size={14} />
      </span>
      <span className="cited-main">
        <span className="cited-summary">{it.title}</span>
        <span className="cited-meta">{tileMeta(it)}</span>
      </span>
      <span className="cited-go">
        <Icon name="external" size={13} />
      </span>
    </SourceLink>
  )
}
