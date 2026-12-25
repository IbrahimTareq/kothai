// The week's three old saves, for the row above Everything. An extra: when it
// cannot be loaded nothing is said, as the board under it says the server is away.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BringBackPick } from '@kothai/api'
import type { UIItem } from '../types'
import { API } from './api'

export interface UIPick {
  item: UIItem
  because: BringBackPick['because']
}

export function useBringBack(active: boolean) {
  const [got, setGot] = useState<{ week: string; picks: UIPick[] } | null>(null)
  // Deleted here, and held back from the server until its Undo runs out: it
  // goes on sending these meanwhile.
  const [dropped, setDropped] = useState<Set<string>>(new Set())
  // An answer from before the row was hidden would bring it back.
  const turn = useRef(0)

  const load = useCallback(() => {
    const mine = ++turn.current
    API.bringBack().then(
      fresh => mine === turn.current && setGot(fresh),
      () => {},
    )
  }, [])
  // A page left open over Monday shows the new week once it is looked at again.
  useEffect(() => {
    if (!active) return
    load()
    const seen = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [active, load])

  // Rejects, with the row back, when the server was not told.
  const hide = async () => {
    if (!got) return
    turn.current++
    setGot({ ...got, picks: [] })
    try {
      await API.hideBringBack(got.week)
      // Nor one asked for while that was on its way.
      turn.current++
    } catch (e) {
      setGot(got)
      throw e
    }
  }
  const drop = (id: string) => setDropped(was => new Set(was).add(id))
  const restore = (id: string) => setDropped(was => new Set([...was].filter(d => d !== id)))
  // Its delete has landed: the server leaves it out by itself now, and sends it
  // again once it is restored from the trash.
  const forget = (id: string) => {
    setGot(was => was && { ...was, picks: was.picks.filter(p => p.item.id !== id) })
    restore(id)
  }
  const patch = (id: string, p: Partial<UIItem>) =>
    setGot(
      was => was && { ...was, picks: was.picks.map(k => (k.item.id === id ? { ...k, item: { ...k.item, ...p } } : k)) },
    )
  return { picks: (got?.picks ?? []).filter(p => !dropped.has(p.item.id)), hide, drop, restore, forget, patch }
}
