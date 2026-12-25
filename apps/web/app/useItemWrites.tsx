// The writes the app makes to a saved item from somewhere that may be gone by
// the time the answer comes back, and the one bar that answers for them.
//
// A delete waits out an undo window before it reaches the server. Undo is a
// local restore, never a server one: the server's delete takes the note off
// every canvas it was drawn on, and restoring it from the trash does not put it
// back there. So the DELETE is only sent once the window closes. Until then the
// server still has the note, and anything that refetches a board would show it
// again — so a change of `scope` (leaving the board, or changing what it shows)
// sends the delete early and takes the Undo with it. So does leaving the page,
// on a keepalive request that outlives it.
//
// It hands back its own bar. Unlike capture's, a delete's answer cannot sit on
// the button that asked: that button went with its card. The bar is always
// mounted, so the live region exists before it has anything to announce. When
// focus fell with the card it takes focus, and its window waits while the
// pointer or focus is on it: focus had dropped to <body>, and the Undo sat
// after the whole board in tab order, out of a keyboard's reach in six seconds
// (test/client/undo-bar). `offer` puts the same Undo on an action already done.
//
// The same holds for any write whose control is gone by the time it fails —
// a tag or note saved from a panel since closed — so `fail` says so here too.
// They had been swallowed, and the screen kept a change the server never took.
// `say` is the unseen half: capture's "Added" is shown on its own button, but
// a fade on a button is never announced (test/client/accessible-names). A link
// saved again changes nothing on the board or the button, so "Already saved" is
// a line in the bar, seen as well as announced, beside any Undo it holds.
//
// While the item view is open the bar lives inside it. That view is a modal:
// everything outside it is hidden from a screen reader, blocked to the pointer
// and out of focus's reach — so an Undo for a tag removed there, drawn in its
// usual place, could be neither seen nor pressed (test/client/undo-bar).
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { createPortal } from 'react-dom'
import type { Found } from '@kothai/api'
import { API } from '../data/api'
import type { ItemSource } from '../data/useItems'
import { Button } from '../ui/Button'
import type { UIItem } from '../types'

const UNDO_MS = 6000

export function useItemWrites(
  notes: ItemSource,
  spaceNotes: MutableRefObject<ItemSource | null>,
  scope: string,
  expanded: UIItem | null,
  setExpanded: Dispatch<SetStateAction<UIItem | null>>,
) {
  const held = useRef<{ item: UIItem } | null>(null)
  // What the bar offers to take back, and what happens when its window closes.
  const [shown, setShown] = useState<{ text: ReactNode; undo: () => void } | null>(null)
  const expire = useRef(() => {})
  const timer = useRef(0)
  const undoRef = useRef<HTMLButtonElement>(null)
  const arm = () => {
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => expire.current(), UNDO_MS)
  }
  const pause = () => clearTimeout(timer.current)
  // Only where focus fell to nothing — the card or × that asked is gone. A
  // canvas keeps its focus through Backspace, and taking it made each next
  // delete begin with a click back on the canvas.
  useEffect(() => {
    const lost = document.activeElement
    if (shown && (!lost || lost === document.body || lost.getAttribute('role') === 'dialog')) undoRef.current?.focus()
  }, [shown])
  // Looked for until it is there: the dialog is portaled in some renders after
  // the one that opens it, and a single look found nothing, leaving the bar
  // behind the modal, hidden and unpressable. On a timer, not animation frames,
  // which a hidden tab never runs. Bounded, in case the dialog never comes.
  const [host, setHost] = useState<Element | null>(null)
  useEffect(() => {
    setHost(null)
    if (!expanded) return
    let wait = 0
    let tries = 60
    const look = () => {
      const dialog = document.querySelector('[role="dialog"]')
      if (dialog) setHost(dialog)
      else if (tries--) wait = window.setTimeout(look, 16)
    }
    look()
    return () => clearTimeout(wait)
  }, [!!expanded])

  const [notice, setNotice] = useState<string | null>(null)
  const [spoken, setSpoken] = useState('')
  // Cleared first, so saying the same words twice is still a change to announce.
  const say = (words: string) => {
    setSpoken('')
    requestAnimationFrame(() => setSpoken(words))
  }
  const noticeTimer = useRef(0)
  const notify = (message: string) => {
    clearTimeout(noticeTimer.current)
    // Cleared first, as in `say`. A timer, since a hidden tab runs no frames.
    setNotice(null)
    window.setTimeout(() => setNotice(message))
    noticeTimer.current = window.setTimeout(() => setNotice(null), UNDO_MS)
  }
  const fail = notify

  const commit = () => {
    const h = held.current
    held.current = null
    // After the delete lands, not alongside it: asked any sooner, the server
    // still counts the note.
    if (h)
      API.deleteItem(h.item.id)
        .then(() => {
          notes.deleteLanded(h.item.id)
          spaceNotes.current?.deleteLanded(h.item.id)
          notes.refreshCounts()
        })
        .catch(() => {
          // The server still has it, so the board does too.
          notes.restoreLocal(h.item)
          spaceNotes.current?.restoreLocal(h.item)
          fail(`Could not delete ${h.item.title || 'that item'}`)
        })
  }
  const close = () => {
    clearTimeout(timer.current)
    setShown(null)
  }
  useEffect(() => {
    window.addEventListener('pagehide', commit)
    return () => {
      window.removeEventListener('pagehide', commit)
      commit()
      close()
    }
  }, [scope])

  // One Undo at a time: a new one sends a held delete and drops the last offer.
  const offer = (text: ReactNode, undo: () => void) => {
    commit()
    expire.current = close
    setShown({
      text,
      undo: () => {
        close()
        undo()
      },
    })
    arm()
  }
  const remove = (it: UIItem) => {
    commit()
    notes.removeLocal(it.id)
    spaceNotes.current?.removeLocal(it.id)
    held.current = { item: it }
    expire.current = () => {
      commit()
      close()
    }
    setShown({ text: <>Deleted {it.title && <b>{it.title}</b>}</>, undo: () => restore(it.id) })
    arm()
  }
  const restore = (id: string) => {
    const h = held.current
    held.current = null
    close()
    if (!h) return
    notes.restoreLocal(h.item)
    spaceNotes.current?.restoreLocal(h.item)
    // Back onto the card it came from, which the bar had taken focus from, once
    // the restore has rendered it.
    setTimeout(() =>
      document.querySelector<HTMLElement>(`.card-open[href$="${id}"], [data-note-id="${id}"] .pile-keep`)?.focus(),
    )
    // The pager drops deltas for a note deleted locally, so one still
    // enriching then missed its result and would have kept its spinner.
    if (h.item.pending)
      API.item(h.item.id)
        .then(fresh => {
          notes.patchLocal(fresh.id, fresh)
          spaceNotes.current?.patchLocal(fresh.id, fresh)
        })
        .catch(() => {})
  }

  // One item's fields, everywhere it is drawn: the board, the open space, the panel.
  const patch = (id: string, p: Partial<UIItem>) => {
    notes.patchLocal(id, p)
    spaceNotes.current?.patchLocal(id, p)
    setExpanded(cur => (cur && cur.id === id ? { ...cur, ...p } : cur))
  }
  // Optimistic tag / note edits; a failed save is put back and said (test/client/silent-writes).
  const update = (id: string, p: { tags?: string[]; note?: string }) => {
    const before = { tags: expanded?.tags, note: expanded?.note } // only the open item edits
    patch(id, p)
    API.updateItem(id, { tags: p.tags, note: p.note }).catch(() => {
      patch(id, before)
      fail('Could not save that change')
    })
    const gone = (before.tags ?? []).filter(t => !p.tags?.includes(t))
    if (p.tags && gone.length === 1)
      offer(
        <>
          Removed tag <b>{gone[0]}</b>
        </>,
        () => update(id, { tags: before.tags ?? [] }),
      )
  }
  // Off the card at once. Undo waits for the removal to land, or the two could
  // arrive the other way round. What the server holds is drawn after either, not
  // a list remembered here: a second find may have been removed meanwhile.
  const removeFind = (item: UIItem, find: Found) => {
    const settle = (it: UIItem) => patch(item.id, { found: it.found })
    patch(item.id, { found: item.found?.filter(f => f.id !== find.id) })
    const gone = API.removeFound(item.id, find.id).catch(() => {
      fail(`Could not remove ${find.name}`)
      return API.item(item.id).then(settle, () => patch(item.id, { found: item.found }))
    })
    offer(
      <>
        Removed <b>{find.name}</b>
      </>,
      () =>
        gone.then(() => API.restoreFound(item.id, find.id)).then(settle, () => fail(`Could not put back ${find.name}`)),
    )
  }
  // Answers whether the link was already saved. That card is updated where it
  // is: inserting it would put an old card at the top as if it were new.
  const save = async (input: string | File): Promise<boolean> => {
    const { item, alreadySaved } = await API.save(input)
    if (alreadySaved) {
      // Deleted and saved again before the Undo ran out: the server still had
      // it, so the save succeeded, the card stayed gone, the Undo bar hid the
      // words, and the held delete then took the item. Saving it again is an Undo.
      if (held.current?.item.id === item.id) restore(item.id)
      patch(item.id, item)
      notify('Already saved')
    } else {
      notes.insertLocal(item)
      notes.refreshCounts()
    }
    return alreadySaved
  }
  // force a fresh classify/embed pass for one item, discarding its current
  // tags; the server flips `pending` immediately so the existing pending-item
  // UI (already used for fresh saves) shows progress with no new loading state
  const retag = (id: string) =>
    API.relabelItem(id)
      .then(note => patch(id, note))
      .catch(() => fail('Could not start a re-tag'))

  const bar = (
    <>
      <div
        className="undo-bar"
        role="status"
        onMouseEnter={() => shown && pause()}
        onMouseLeave={() => shown && arm()}
        onFocus={() => shown && pause()}
        onBlur={() => shown && arm()}
      >
        {/* Beside an Undo, not under it: drawn in its place, "Already saved"
            for a link saved while a delete waited was neither seen nor said. */}
        {notice && <span className="undo-bar-text">{notice}</span>}
        {shown && (
          <>
            <span className="undo-bar-text">{shown.text}</span>
            <Button size="xs" ref={undoRef} onClick={shown.undo}>
              Undo
            </Button>
          </>
        )}
      </div>
      <span className="sr-only" role="status">
        {spoken}
      </span>
    </>
  )
  return { save, remove, update, removeFind, retag, patch, offer, fail, say, bar: host ? createPortal(bar, host) : bar }
}
