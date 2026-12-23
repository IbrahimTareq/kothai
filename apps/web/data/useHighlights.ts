// The open item's highlights, shared by the stage that draws and makes them
// (HighlightPill.tsx) and the sidebar section that lists them (Highlights.tsx).
// Expanded.tsx renders both but fetches neither: the stage asks for the item in
// full (useFullItem), so the stage says what it got and what each add or remove
// answered, and the sidebar reads it from here. One expanded view is open at a
// time, so one slot, kept with the id it is for: a swipe to the next item
// would otherwise list the last one's highlights until its fetch came back.
import { useSyncExternalStore } from 'react'
import type { UIItem } from '../types'

type Highlight = NonNullable<UIItem['highlights']>[number]

let shown: { id: string; list: Highlight[] } | null = null
const listeners = new Set<() => void>()
const NONE: Highlight[] = []

export function showHighlights(id: string, list: Highlight[]): void {
  shown = { id, list }
  for (const l of listeners) l()
}

export const isShown = (id: string): boolean => shown?.id === id

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
const read = () => shown

export function useHighlights(id: string): Highlight[] {
  // Read the same on a server render: the expanded view is rendered to a
  // string in its tests (gist.test.ts), which asks for one.
  const now = useSyncExternalStore(subscribe, read, read)
  return now?.id === id ? now.list : NONE
}
