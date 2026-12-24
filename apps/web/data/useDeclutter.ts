// A pile of old saves, the marks on it, and what was last decided. App holds it,
// not the view, so that opening a card and closing it again keeps the marks.
import { useEffect, useRef, useState } from 'react'
import type { Pile } from '@kothai/api'
import type { UIItem } from '../types'
import { API, apiError } from './api'

type UIPile = Omit<Pile, 'items'> & { items: UIItem[] }

const reason = (e: unknown, fallback: string) =>
  apiError(e, fallback, { network: 'Could not reach the server. Check that it is running and try again.' })

export function useDeclutter(active: boolean) {
  const [pile, setPile] = useState<UIPile | null>(null)
  const [kept, setKept] = useState<Set<string>>(new Set())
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
  const decided = useRef<{ pile: UIPile; kept: Set<string> } | null>(null)
  // Deleted in the item view. The delete waits out its own Undo before it is
  // sent, so the server goes on dealing these, and a keep would bring one back.
  const dropped = useRef(new Set<string>())

  const without = (p: UIPile): UIPile => {
    const items = p.items.filter(i => !dropped.current.has(i.id))
    return { ...p, items, total: p.total - (p.items.length - items.length) }
  }
  const put = (next: UIPile | null, marks: Iterable<string> = []) => {
    turn.current++
    setPile(next)
    setKept(new Set(marks))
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
    const deal = async (from?: string | null) => {
      const next = await API.nextPile(from)
      return next && without(next)
    }
    try {
      let next = await deal(topic)
      // Nothing in it but what was just deleted. Asked once more only: with
      // nothing else old left, the same pile would come back for ever.
      if (next && !next.items.length) next = await deal(next.topic)
      if (mine === turn.current) put(next?.items.length ? next : null)
    } catch (e) {
      if (mine !== turn.current) return
      if (!pile?.items.length) {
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
      dropped.current.clear()
      put(null)
      setDealt(0)
      setLoading(true)
      setBusy(false)
      setError(null)
      setDone(null)
    }
  }, [active])

  // Decided, or its last card deleted.
  const spent = pile?.items.length === 0
  useEffect(() => {
    if (spent && !busy) void load(pile?.topic)
  }, [spent, busy])

  // One at a time, and nothing it answers counts once the page is left.
  const send = async (request: () => Promise<() => void>, failure: string) => {
    if (sending.current) return
    const mine = visit.current
    sending.current = true
    setBusy(true)
    setError(null)
    let finish: () => void
    try {
      finish = await request()
    } catch (e) {
      finish = () => setError(reason(e, failure))
    }
    if (mine !== visit.current) return
    sending.current = false
    setBusy(false)
    finish()
  }

  const decide = async () => {
    if (!pile?.items.length) return
    const ids = pile.items.map(i => i.id)
    await send(async () => {
      // A pile asked for before this must not take the place of the one being decided.
      turn.current++
      setLoading(false)
      const now = await API.declutter({
        keep: ids.filter(id => kept.has(id)),
        letGo: ids.filter(id => !kept.has(id)),
      })
      return () => {
        decided.current = { pile, kept }
        setDone({ keep: now.kept, letGo: now.letGo })
        setPile({ ...pile, items: [] })
      }
    }, 'Could not save that. Nothing was let go.')
  }

  const undo = async () => {
    const was = decided.current
    if (!done || !was) return
    await send(async () => {
      await API.undoDeclutter(done)
      return () => {
        setDone(null)
        put(without(was.pile), was.kept)
      }
    }, 'Could not undo that.')
  }

  const toggle = (id: string) => {
    if (sending.current) return
    setKept(marks => {
      const next = new Set(marks)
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
      dropped.current.add(id)
      setPile(p => p && without(p))
      setKept(marks => new Set([...marks].filter(k => k !== id)))
    },
    // An edit made in the item view. The card kept its old copy: opened again it
    // showed no note, and the next edit would have been saved over the first.
    patch: (id: string, p: Partial<UIItem>) =>
      setPile(was => was && { ...was, items: was.items.map(i => (i.id === id ? { ...i, ...p } : i)) }),
  }
}
