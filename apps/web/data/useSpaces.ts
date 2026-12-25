// The Spaces (spaces) list and every mutation the app makes to it.
//
// Lifted out of App.tsx, where its first eight handlers sat among ~30 other pieces
// of unrelated state. They form a closed set: nothing here reads or writes any
// other App state, and the only dependency is the API's spaces — so this is
// the whole feature, not a slice of one.
//
// Two write postures, deliberately different:
//   - rename / describe / setSpaceAuto / saveCanvas are optimistic. They are local edits the
//     server cannot disagree with, so the UI moves first and a failed request
//     is swallowed. delete moves first too, then refetches either way: the
//     server lifts the space's sub-spaces up a level, which the client cannot
//     see coming.
//   - create / tag-edit / move / add / remove await the server, because its
//     response reflects work the client cannot predict, or refuses it —
//     smart-rule backfill deciding which notes a tag change pulls in,
//     membership after an add, a move into a loop.
// On failure the second group refetches rather than guessing, which is what
// `refetch` is: the same four-line recovery that used to be written out at
// each of those call sites.
import { useCallback, useEffect, useState } from 'react'
import type { CanvasDoc } from '@kothai/api'
import { API } from './api'
import type { Space } from '../types'

export interface SpaceSource {
  spaces: Space[]
  reloadSpaces: () => void
  createSpace: (name: string, tags: string[], parentId?: string) => Promise<Space>
  renameSpace: (id: string, name: string) => void
  describeSpace: (id: string, description: string) => void
  setSpaceAuto: (id: string, auto: boolean) => void
  saveCanvas: (id: string, canvas: CanvasDoc) => void
  editSpaceTags: (id: string, tags: string[]) => Promise<void>
  moveSpace: (id: string, parentId: string | null) => Promise<void>
  deleteSpace: (id: string) => void
  addToSpace: (cid: string, itemId: string) => Promise<void>
  removeFromSpace: (cid: string, itemId: string) => Promise<void>
}

export function useSpaces(): SpaceSource {
  const [spaces, setSpaces] = useState<Space[]>([])

  // One function for good: an effect that calls it runs again for a new one.
  const refetch = useCallback(() => {
    API.spaces()
      .then(setSpaces)
      .catch(() => {})
  }, [])
  const sync = (c: Space) => setSpaces(prev => prev.map(x => (x.id === c.id ? c : x)))
  // Await the server and adopt its answer; on failure fall back to the truth.
  const commit = async (run: () => Promise<Space>) => {
    try {
      sync(await run())
    } catch {
      refetch()
    }
  }

  useEffect(refetch, [refetch])

  return {
    spaces,
    reloadSpaces: refetch,
    createSpace: async (name, tags, parentId) => {
      const c = await API.createSpace({ name, tags, parentId })
      setSpaces(prev => [c, ...prev])
      return c
    },
    renameSpace: (id, name) => {
      setSpaces(prev => prev.map(c => (c.id === id ? { ...c, name } : c)))
      API.updateSpace(id, { name }).catch(refetch)
    },
    describeSpace: (id, description) => {
      setSpaces(prev => prev.map(c => (c.id === id ? { ...c, description: description || undefined } : c)))
      API.updateSpace(id, { description }).catch(refetch)
    },
    setSpaceAuto: (id, auto) => {
      setSpaces(prev => prev.map(c => (c.id === id ? { ...c, auto } : c)))
      API.updateSpace(id, { auto }).catch(refetch)
    },
    // The mounted canvas is the authority for the space it shows; this only
    // keeps the app's copy current so leaving and returning shows the latest
    // board. A failed write refetches, since a stale canvas is a lost layout.
    saveCanvas: (id, canvas) => {
      setSpaces(prev => prev.map(c => (c.id === id ? { ...c, canvas } : c)))
      API.updateSpace(id, { canvas }).catch(refetch)
    },
    editSpaceTags: (id, tags) => commit(() => API.updateSpace(id, { tags })),
    moveSpace: (id, parentId) => commit(() => API.updateSpace(id, { parentId })),
    // The server moves a deleted space's sub-spaces up a level
    // (spaces.remove), so the list is refetched once it lands rather
    // than guessed at.
    deleteSpace: id => {
      setSpaces(prev => prev.filter(c => c.id !== id))
      API.deleteSpace(id).then(refetch, refetch)
    },
    addToSpace: (cid, itemId) => commit(() => API.addToSpace(cid, itemId)),
    removeFromSpace: (cid, itemId) => commit(() => API.removeFromSpace(cid, itemId)),
  }
}
