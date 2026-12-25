// Space.tsx — one space: its name (rename, nest, move, delete), its
// description, the smart rule tags that fill it, its sub-spaces, and its items
// as a grid or a canvas. The landing that lists every space is Spaces.tsx.
import { useState, useRef, type MutableRefObject } from 'react'
import { Icon } from '../components/icons'
import { ItemCard } from '../components/Cards'
import { WindowedBoard } from '../components/Board'
import { useScrollEdges } from '../layout/useScrollEdges'
import { suggestTags } from '../domain/tagSuggest'
import { CanvasLoading, LazyCanvas } from '../components/LazyCanvas'
import type { ItemSource } from '../data/useItems'
import { useSpaceMembers } from '../data/useSpaceMembers'
import type { CanvasDoc } from '@kothai/api'
import type { Space, UIItem, ViewMode } from '../types'
import { Button } from '../ui/Button'
import { PageHeader } from '../ui/PageHeader'
import { Chip } from '../ui/Chip'
import { Segmented } from '../ui/Segmented'
import { Popover } from '../ui/Popover'
import { Input } from '../ui/Input'
import { SpaceDescription } from '../components/SpaceDescription'
import { SpaceActions } from '../components/SpaceActions'
import { SpaceGrid } from './Spaces'
import { spacePath } from '../domain/spaceTree'

interface SpaceViewProps {
  space: Space | null
  view: ViewMode
  setView: (v: ViewMode) => void
  onExpand: (item: UIItem) => void
  spaces: Space[]
  addToSpace: (cid: string, itemId: string) => void
  removeFromSpace: (cid: string, itemId: string) => void
  /** The app's undo bar, for a change already made (useItemWrites). */
  offer: (text: string, undo: () => void) => void
  renameSpace: (id: string, name: string) => void
  describeSpace: (id: string, description: string) => void
  setSpaceAuto: (id: string, auto: boolean) => void
  editSpaceTags: (id: string, tags: string[]) => void
  saveCanvas: (id: string, doc: CanvasDoc) => void
  deleteSpace: (id: string) => void
  createSpace: (name: string, tags: string[], parentId?: string) => Promise<Space>
  moveSpace: (id: string, parentId: string | null) => void
  navigate: (next: string) => void
  // App's delete/update handlers also drive the ExpandedView modal, which is
  // mounted at the App level (outside this component) — so a tag edit or
  // delete made from the modal needs a way to reach this space's own
  // pager too, or the board behind the modal would show stale data until the
  // next full fetch. App hands us its ref; we keep it pointed at our `notes`.
  notesRef?: MutableRefObject<ItemSource | null>
}

export function SpaceView({
  space,
  view,
  setView,
  onExpand,
  spaces,
  addToSpace,
  removeFromSpace,
  offer,
  renameSpace,
  describeSpace,
  setSpaceAuto,
  editSpaceTags,
  saveCanvas,
  deleteSpace,
  createSpace,
  moveSpace,
  navigate,
  notesRef,
}: SpaceViewProps) {
  const [renaming, setRenaming] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [tagDraft, setTagDraft] = useState('')
  const [addingTag, setAddingTag] = useState(false)
  const [board, setBoard] = useState(false) // false = grid, true = canvas
  const [describing, setDescribing] = useState(false)
  const [creating, setCreating] = useState(false) // a sub-space's draft card is showing
  const scrollRef = useRef<HTMLDivElement>(null)

  const { notes, collItems, membersReady, takeOut } = useSpaceMembers(space, board, notesRef)

  // The rule strip scrolls sideways on phones, so it carries the same fade
  // hints the Everything filter bar does — one module, one behaviour.
  const { ref: ruleRef, className: ruleFade } = useScrollEdges('x', [space?.tags.length])
  if (!space) {
    return (
      <div className="collection-view">
        <div className="gal-scroll">
          <div className="empty">
            <p>Space not found</p>
            <Button onClick={() => navigate('spaces')}>All spaces</Button>
          </div>
        </div>
      </div>
    )
  }

  // Board-originated remove: also drop the item from this space's own
  // pager immediately, rather than waiting on the next fetch. A delete needs
  // no such step — App's deleteItem reaches this pager through notesRef, and
  // has to find the card still in it to put it back on Undo.
  const handleRemoveFrom = (cid: string, itemId: string) => {
    if (cid === space.id) takeOut(itemId)
    removeFromSpace(cid, itemId)
  }

  const commitName = () => {
    const nm = nameDraft.trim()
    if (nm && nm !== space.name) renameSpace(space.id, nm)
    setRenaming(false)
  }
  const startRename = () => {
    setNameDraft(space.name)
    setRenaming(true)
  }
  const removeTag = (t: string) =>
    editSpaceTags(
      space.id,
      space.tags.filter(x => x !== t),
    )
  const del = () => {
    deleteSpace(space.id)
    // Its sub-spaces were just moved up into its parent, so that is where you were in the tree.
    navigate(space.parentId ? `space:${space.parentId}` : 'spaces')
  }
  const children = spaces.filter(c => c.parentId === space.id)
  // Before the empty message, which said "Nothing here yet" of a full space.
  const loadFailed = notes.failed && (
    <div className="empty" role="alert">
      <p>Couldn’t load this space</p>
      <Button onClick={notes.retry}>Try again</Button>
    </div>
  )
  // Into the new space, as from the landing: it is empty, and filling it is next.
  const createSub = async (name: string) => {
    const c = await createSpace(name, [], space.id)
    setCreating(false)
    navigate(`space:${c.id}`)
  }
  // Sub-spaces show in grid mode only (the canvas has no card for one), so
  // starting one leaves the canvas.
  const newSub = () => {
    setBoard(false)
    setCreating(true)
  }

  // ---- rule-tag builder ---------------------------------------------------
  // A smart space auto-includes any vault item carrying one of its rule tags,
  // so the picker surfaces every tag in the vault with a live item-count — you
  // pick a rule and see its reach, instead of typing a tag string blind.
  const closeRuleAdd = () => {
    setAddingTag(false)
    setTagDraft('')
  }
  const addRule = (tag: string) => {
    const t = tag.trim().toLowerCase()
    if (t && !space.tags.includes(t)) editSpaceTags(space.id, [...space.tags, t])
    setTagDraft('') // keep the popover open for adding several rules in a row
  }

  // Ranking and the "offer to create this one" rule live in domain/tagSuggest.ts,
  // covered by test/client/tag-suggest.test.ts.
  const q = tagDraft.trim().toLowerCase()
  // Column count and grid-or-canvas are ways of looking at items, so an empty
  // space shows neither, as Everything does. A canvas can hold text and frames
  // with no members, though: one that exists, or is open, keeps its switch.
  const showDisplay = board || space.count > 0 || !!space.canvas?.nodes.length
  const { suggestions, canAddNew, poolSize } = suggestTags(collItems, space.tags, tagDraft)

  return (
    <div className="collection-view">
      {/* The count belongs to the name, so it sits against it. Rename, nest,
          move and delete are what you do to the SPACE, so they sit on its
          identity row — delete used to be on the view toolbar with only a
          hairline between it and "Canvas", which gave an irreversible action
          the same weight as a view switch. The toolbar is what fills the space
          on the left and how you look at it on the right; density sits at the
          left of the display group so dropping it in canvas mode never moves
          the view switch. */}
      <PageHeader
        // Drawn on every space, top level included, so the title sits at one
        // height whichever space is open.
        trail={[
          { key: 'spaces', label: 'Spaces', onClick: () => navigate('spaces') },
          ...spacePath(spaces, space.id)
            .slice(0, -1)
            .map(s => ({ key: s.id, label: s.name, onClick: () => navigate(`space:${s.id}`) })),
        ]}
        title={
          renaming ? (
            <input
              className="coll-name-input"
              autoFocus
              aria-label="Space name"
              value={nameDraft}
              onChange={e => setNameDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') commitName()
                if (e.key === 'Escape') setRenaming(false)
              }}
              onBlur={commitName}
            />
          ) : (
            <span className="coll-name" onClick={startRename}>
              {space.name}
            </span>
          )
        }
        meta={renaming ? null : `${collItems.length} item${collItems.length === 1 ? '' : 's'}`}
        actions={
          renaming ? null : (
            <SpaceActions
              space={space}
              spaces={spaces}
              onRename={startRename}
              onDescribe={() => setDescribing(true)}
              onAuto={auto => setSpaceAuto(space.id, auto)}
              onNewSub={newSub}
              onMove={parentId => moveSpace(space.id, parentId)}
              onDelete={del}
            />
          )
        }
        summary={
          <SpaceDescription
            text={space.description}
            editing={describing}
            setEditing={setDescribing}
            onSave={d => describeSpace(space.id, d)}
          />
        }
        filters={
          <div className={`coll-rule${ruleFade}`} ref={ruleRef}>
            {/* Named, and drawn as an item's tags are, because this row sits
                exactly where Everything's filters do — but a click here stops
                a tag filling the space, where a click there only narrows the
                view. */}
            {space.tags.length > 0 && <span className="eyebrow coll-rule-label">Auto-adds</span>}
            {space.tags.map(t => (
              <Chip key={t} compact removeLabel={`Stop auto-adding ${t}`} onRemove={() => removeTag(t)}>
                {t}
              </Chip>
            ))}
            <div className="coll-ruleadd">
              <Popover
                label="Auto-add a tag"
                open={addingTag}
                onOpenChange={open => (open ? setAddingTag(true) : closeRuleAdd())}
                trigger={
                  <Chip compact add>
                    {space.tags.length ? '+ Tag' : '+ Auto-add by tag'}
                  </Chip>
                }
              >
                <p className="rulepop-hint">Items tagged with any of these automatically join this space.</p>
                <Input
                  compact
                  className="rulepop-input"
                  value={tagDraft}
                  aria-label="Filter or add a tag"
                  placeholder="Filter or add a tag…"
                  onChange={e => setTagDraft(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      const pick = suggestions[0]?.tag ?? q
                      if (pick) addRule(pick)
                    }
                  }}
                />
                <div className="rulepop-list">
                  {suggestions.map(({ tag, count }) => (
                    <button key={tag} className="menu-item" onClick={() => addRule(tag)}>
                      <span className="menu-label">{tag}</span>
                      <span className="menu-trailing meta">
                        {count} item{count === 1 ? '' : 's'}
                      </span>
                    </button>
                  ))}
                  {canAddNew && (
                    <button className="menu-item rulepop-new" onClick={() => addRule(q)}>
                      <span className="menu-label">+ Add “{q}”</span>
                      <span className="menu-trailing meta">new</span>
                    </button>
                  )}
                  {!suggestions.length && !canAddNew && (
                    <p className="menu-empty">{poolSize ? 'No matching tags' : 'No tags on your saves yet'}</p>
                  )}
                </div>
              </Popover>
            </div>
          </div>
        }
        display={
          showDisplay && (
            <>
              {!board && (
                <Segmented
                  label="Columns"
                  className="view-toggle"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'grid4', label: <Icon name="grid4" size={16} />, title: '4 columns' },
                    { value: 'grid6', label: <Icon name="grid6" size={16} />, title: '6 columns' },
                    { value: 'grid8', label: <Icon name="grid8" size={16} />, title: '8 columns' },
                  ]}
                />
              )}
              <Segmented
                label="View mode"
                value={board ? 'canvas' : 'grid'}
                onChange={v => setBoard(v === 'canvas')}
                options={[
                  { value: 'grid', label: 'Grid' },
                  { value: 'canvas', label: 'Canvas' },
                ]}
              />
            </>
          )
        }
      />

      {board ? (
        membersReady ? (
          <LazyCanvas
            spaceId={space.id}
            items={collItems}
            doc={space.canvas}
            onSave={d => saveCanvas(space.id, d)}
            onExpand={onExpand}
            onRemoveItem={id => handleRemoveFrom(space.id, id)}
            onAddItem={id => addToSpace(space.id, id)}
            onOffer={offer}
          />
        ) : (
          // Membership isn't fully loaded yet — mounting Canvas now would have
          // it treat not-yet-loaded members as departed and delete their cards
          // (see membersReady above). Wait rather than risk that.
          loadFailed || <CanvasLoading />
        )
      ) : (
        <div className="gal-scroll" ref={scrollRef}>
          {/* Sub-spaces first, like folders above files. The board under them
              windows from where it starts (components/Board.tsx). */}
          {(children.length > 0 || creating) && (
            <SpaceGrid
              spaces={children}
              all={spaces}
              creating={creating}
              onCreate={createSub}
              onCancel={() => setCreating(false)}
              navigate={navigate}
            />
          )}
          {collItems.length > 0 ? (
            <WindowedBoard
              items={collItems}
              view={view}
              scroller={scrollRef}
              ready={notes.ready}
              renderItem={it => (
                <ItemCard
                  item={it}
                  space={space.id}
                  onExpand={onExpand}
                  spaces={spaces}
                  onAddTo={addToSpace}
                  onRemoveFrom={handleRemoveFrom}
                />
              )}
            />
          ) : (
            // A space holding only sub-spaces is not empty, so it shows them
            // without the prompt to fill it.
            loadFailed ||
            (children.length === 0 && !creating && (
              // The button is the way to fill it, which the message only named.
              <div className="empty">
                <p>{space.tags.length > 0 ? 'Nothing matches its tags yet' : 'Nothing here yet'}</p>
                <Button onClick={() => navigate('all')}>Browse Everything</Button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
