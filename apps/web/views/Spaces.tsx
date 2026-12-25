// Spaces.tsx — the Spaces landing: a card for every top-level space, and the
// draft card that makes a new one. One space's own view is Space.tsx, which
// draws the spaces inside it with the same SpaceGrid.
import { useState } from 'react'
import { Icon } from '../components/icons'
import { SpaceSortLine } from '../components/SpaceSortLine'
import { useSpaceSort } from '../data/useSpaceSort'
import type { Space, UIItem } from '../types'
import { Button } from '../ui/Button'
import { PageHeader } from '../ui/PageHeader'
import { Input } from '../ui/Input'

interface SpacesViewProps {
  spaces: Space[]
  createSpace: (name: string, tags: string[]) => Promise<Space>
  navigate: (next: string) => void
  reloadSpaces: () => void
}

// A space's cover is a set, not a picture: its newest three members (withCovers
// in apps/server/core/db/spaces.ts), one large beside two stacked. One thumbnail
// made a space look like an item, and threw away two covers the server sent.
// Pictures only, or the newest one's words when none has a picture: a note beside
// pictures got a cell a third of the card wide, where it was cut mid-word and
// mid-line. An empty one is a plain field: the count under it already says so.
function SpaceCover({ covers = [] }: { covers?: UIItem[] }) {
  const pictures = covers.flatMap(it => (it.thumb ? [{ id: it.id, src: it.thumb }] : []))
  const words = covers[0]?.title || covers[0]?.note
  if (!pictures.length)
    return <div className="tile-media space-words">{words && <span className="tile-excerpt">{words}</span>}</div>
  return (
    <div className="tile-media space-cover" data-n={pictures.length}>
      {pictures.map(it => (
        <div key={it.id} className="space-cover-cell">
          <img src={it.src} alt="" loading="lazy" />
        </div>
      ))}
    </div>
  )
}

interface SpaceGridProps {
  spaces: Space[] // the cards to draw
  all: Space[] // every space, to count the ones inside each card's
  creating: boolean
  onCreate: (name: string) => Promise<void>
  onCancel: () => void
  navigate: (next: string) => void
}

// A grid of space cards, led by the draft card while one is being named. The
// landing draws the top level with it; a space draws the spaces inside it. A
// new space asks only for a name: rules are added inside it, from the picker
// that shows each tag's reach — the comma-separated field this replaced was
// typed blind.
export function SpaceGrid({ spaces, all, creating, onCreate, onCancel, navigate }: SpaceGridProps) {
  const [name, setName] = useState('')
  const cancel = () => {
    setName('')
    onCancel()
  }
  const submit = async () => {
    const nm = name.trim()
    if (!nm) return
    await onCreate(nm)
    setName('')
  }
  return (
    <div className="spaces-grid">
      {creating && (
        // An outline where a cover goes: a place for a space, not yet a space.
        <div className="tile space-card space-draft">
          <SpaceCover />
          <div className="tile-cap">
            <Input
              compact
              autoFocus
              aria-label="Space name"
              placeholder="Name this space"
              enterKeyHint="done"
              value={name}
              onChange={e => setName(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') submit()
                if (e.key === 'Escape') cancel()
              }}
              onBlur={() => !name.trim() && cancel()}
            />
          </div>
        </div>
      )}
      {spaces.map(c => {
        const inside = all.filter(s => s.parentId === c.id).length
        return (
          // The same .tile the Ask thread's citations use — a space
          // card and a citation card are both a cover, a name and a
          // line of small print, so they share one shape.
          <button key={c.id} className="tile space-card" onClick={() => navigate(`space:${c.id}`)}>
            <SpaceCover covers={c.covers} />
            <div className="tile-cap">
              <span className="tile-title">{c.name}</span>
              {/* Only the counts. A smart space's spark was here, and before
                  that on the cover: it set the counts out of line from card to
                  card, for something the space's own header says in words. */}
              <span className="tile-meta meta">
                {inside > 0 && `${inside} space${inside === 1 ? '' : 's'} · `}
                {c.count} item{c.count === 1 ? '' : 's'}
              </span>
            </div>
          </button>
        )
      })}
    </div>
  )
}

// The Spaces landing: the top level only. A space inside another is reached
// through it, so listing it here too would show it twice.
export function SpacesView({ spaces, createSpace, navigate, reloadSpaces }: SpacesViewProps) {
  const [creating, setCreating] = useState(false)
  const sorting = useSpaceSort(reloadSpaces)
  const roots = spaces.filter(c => !c.parentId)

  const create = async (name: string) => {
    const c = await createSpace(name, [])
    setCreating(false)
    navigate(`space:${c.id}`)
  }
  // The plus is the icon Capture and the item view's "Add to space" draw; a
  // full-width ＋ character sat on a different baseline beside them.
  const newSpace = (
    <Button onClick={() => setCreating(true)}>
      <Icon name="plus" size={14} /> New space
    </Button>
  )

  const sortSaves = (
    <Button disabled={sorting.running} onClick={sorting.start}>
      Sort my saves
    </Button>
  )

  return (
    <div className="spaces-view">
      {/* A bare number: "Spaces 7 spaces" said the word twice. With none yet,
          the message below holds the button, so the header does not repeat it. */}
      <PageHeader
        title="Spaces"
        meta={roots.length || null}
        actions={
          roots.length > 0 && (
            <>
              {sortSaves}
              {newSpace}
            </>
          )
        }
        summary={<SpaceSortLine {...sorting} />}
      />

      <div className="gal-scroll">
        {roots.length === 0 && !creating ? (
          <div className="empty">
            <p>No spaces yet. Kothai can sort your saves into spaces for you, or make one yourself.</p>
            <div className="empty-ways">
              {sortSaves}
              {newSpace}
            </div>
          </div>
        ) : (
          <SpaceGrid
            spaces={roots}
            all={spaces}
            creating={creating}
            onCreate={create}
            onCancel={() => setCreating(false)}
            navigate={navigate}
          />
        )}
      </div>
    </div>
  )
}
