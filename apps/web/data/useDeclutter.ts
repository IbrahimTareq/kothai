// A pile of old saves, the marks on it, and what was last decided. App holds it,
// not the view, so that opening a card and closing it again keeps the marks.
import { useEffect, useRef, useState } from 'react'
import type { Pile } from '@kothai/api'
import type { UIItem } from '../types'
import { API, apiError } from './api'

type UIPile = Omit<Pile, 'items'> & { items: UIItem[] }

const UNREACHED = 'Could not reach the server. Check that it is running and try again.'
const reason = (e: unknown, fallback: string, network = UNREACHED) => apiError(e, fallback, { network })

export function useDeclutter(active: boolean) {
  // As dealt and as marked, deleted saves included: what is returned leaves
  // those out, so a delete undone has its card, its place and its mark back.
  const [all, setAll] = useState<UIPile | null>(null)
  const [marks, setMarks] = useState<Set<string>>(new Set())
  // Deleted in the item view. The delete waits out its own Undo before it is
  // sent, so the server goes on dealing these, and a keep would bring one back.
  const [dropped, setDropped] = useState<Set<string>>(new Set())
  // How many times what is on the page was replaced: the view goes back to the top.
  const [dealt, setDealt] = useState(0)
  const [loading, setLoading] = useState(true)
  // A decision or an undo is on its way.
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // There is no pile because it could not be loaded, not because none is left.
  const [unloaded, setUnloaded] = useState(false)
  const [done, setDone] = useState<{ keep: string[]; letGo: string[] } | null>(null)

  // Refs, because a second click can come before the first one has rendered.
  const sending = useRef(false)
  // The newest request for a pile, and the current stay on the page: an answer
  // to an older one is dropped.
  const turn = useRef(0)
  const visit = useRef(0)
  // The topic the last request came after, to ask the same again.
  const after = useRef<string | null | undefined>(undefined)
  // The pile that was decided, for Undo to show again.
  const decided = useRef<{ pile: UIPile; marks: Set<string> } | null>(null)
  // Where each deleted card was, for one undone after its pile has gone.
  const from = useRef(new Map<string, { pile: UIPile; marked: boolean }>())

  const items = all?.items.filter(i => !dropped.has(i.id)) ?? []
  // For what runs later than the render it was made in: an answer, and the
  // delete's Undo, which the undo bar keeps from the moment of the delete.
  const now = useRef({ all, marks, dropped, items })
  now.current = { all, marks, dropped, items }

  const pile = all && { ...all, items, total: all.total - (all.items.length - items.length) }
  // From the cards on the page, never from the marks alone: those outlive a
  // decision, and "Keep 1" stood over an unmarked card that it then let go.
  const kept = new Set(items.filter(i => marks.has(i.id)).map(i => i.id))

  const put = (next: UIPile | null, marked: Iterable<string> = []) => {
    turn.current++
    setAll(next)
    setMarks(new Set(marked))
    setDealt(n => n + 1)
    setLoading(false)
    setUnloaded(false)
  }

  const load = async (topic?: string | null) => {
    const mine = ++turn.current
    after.current = topic
    setLoading(true)
    setUnloaded(false)
    setError(null)
    const bare = (p: UIPile | null) => p?.items.every(i => now.current.dropped.has(i.id))
    try {
      let next = await API.nextPile(topic)
      // Nothing in it but what was just deleted. Asked once more only: with
      // nothing else old left, the same pile would come back for ever.
      if (next && bare(next)) next = await API.nextPile(next.topic)
      if (mine === turn.current) put(bare(next) ? null : next)
    } catch (e) {
      if (mine !== turn.current) return
      if (!now.current.items.length) {
        put(null)
        setUnloaded(true)
      }
      setLoading(false)
      setError(reason(e, 'Could not load a pile.'))
    }
  }

  useEffect(() => {
    if (!active) return
    void load()
    return () => {
      visit.current++
      sending.current = false
      from.current.clear()
      setDropped(new Set())
      put(null)
      setDealt(0)
      setLoading(true)
      setBusy(false)
      setError(null)
      setDone(null)
    }
  }, [active])

  // Decided, or its last card deleted.
  const spent = all !== null && !items.length
  useEffect(() => {
    // Not while one is on its way: asked again after an Undo that failed, it
    // cleared the words that said so.
    if (spent && !busy && !loading) void load(all.topic)
  }, [spent, busy])

  // One at a time, and nothing it answers counts once the page is left.
  const send = async (request: () => Promise<() => void>, failure: string, lost?: string) => {
    if (sending.current) return
    const mine = visit.current
    sending.current = true
    setBusy(true)
    setError(null)
    let finish: () => void
    try {
      finish = await request()
    } catch (e) {
      finish = () => setError(reason(e, failure, lost))
    }
    if (mine !== visit.current) return
    sending.current = false
    setBusy(false)
    finish()
  }

  const decide = async () => {
    if (!all || !items.length) return
    const ids = items.map(i => i.id)
    const request = async () => {
      // A pile asked for before this must not take the place of the one being decided.
      turn.current++
      setLoading(false)
      const answer = await API.declutter({
        keep: ids.filter(id => kept.has(id)),
        letGo: ids.filter(id => !kept.has(id)),
      })
      return () => {
        // As it is now, not as it was sent: an edit, or a delete undone, may
        // have come in between.
        if (now.current.all) decided.current = { pile: now.current.all, marks: now.current.marks }
        setDone({ keep: answer.kept, letGo: answer.letGo })
        // Only what was decided: a delete undone meanwhile has its card back.
        setAll(was => {
          if (!was) return was
          const left = was.items.filter(i => !ids.includes(i.id))
          return { ...was, items: left, total: was.total - (was.items.length - left.length) }
        })
      }
    }
    // Lost can be the answer alone, with the pile already in the trash.
    const lost = 'This may have gone through. Press again to make sure, or look in Settings, under Trash.'
    await send(request, 'Could not save that.', lost)
  }

  const undo = async () => {
    const was = decided.current
    if (!done || !was) return
    await send(async () => {
      await API.undoDeclutter(done)
      return () => {
        setDone(null)
        put(was.pile, was.marks)
      }
    }, 'Could not undo that.')
  }

  const toggle = (id: string) => {
    if (sending.current) return
    setMarks(was => {
      const next = new Set(was)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  return {
    pile,
    dealt,
    loading,
    busy,
    error,
    unloaded,
    kept,
    done,
    toggle,
    decide,
    // Also the way to try again when no pile could be loaded.
    another: () => {
      if (!sending.current) void load(pile ? pile.topic : after.current)
    },
    undo,
    drop: (id: string) => {
      if (all?.items.some(i => i.id === id)) from.current.set(id, { pile: all, marked: marks.has(id) })
      setDropped(was => new Set(was).add(id))
    },
    // The delete was undone, or the server refused it. Back in its place; when
    // its pile has gone, first in the one that is up, whose marks are the
    // person's and stay; and with none up, by itself, or "Nothing old left to
    // sort" stood over a save that was there again.
    restore: (id: string) => {
      const was = from.current.get(id)
      from.current.delete(id)
      setDropped(ids => new Set([...ids].filter(i => i !== id)))
      if (!was) return
      const { pile, marked } = was
      const card = pile.items.filter(i => i.id === id)
      const up = now.current
      const here = up.all?.items.some(i => i.id === id)
      if (!here && !up.items.length) {
        // Only here, where what failed was loading a pile. A refused delete also
        // comes this way, with no press from anybody, and took the word that a
        // decision had failed off the page.
        setError(null)
        put({ ...pile, items: card, total: pile.total - pile.items.length + 1 }, marked ? [id] : [])
        return
      }
      // The next pile may be on its way, if this was the last card.
      turn.current++
      setLoading(false)
      if (!here) setAll(p => p && { ...p, items: [...card, ...p.items], total: p.total + 1 })
      if (marked) setMarks(m => new Set([id, ...m]))
    },
    // An edit made in the item view. The card kept its old copy: opened again it
    // showed no note, and the next edit would have been saved over the first.
    patch: (id: string, p: Partial<UIItem>) => {
      const edit = (was: UIPile): UIPile => ({ ...was, items: was.items.map(i => (i.id === id ? { ...i, ...p } : i)) })
      setAll(was => was && edit(was))
      // And the one Undo would show again.
      if (decided.current) decided.current.pile = edit(decided.current.pile)
    },
  }
}
