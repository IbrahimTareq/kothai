// Spaces arrive as one flat list and nest by parentId, as in
// apps/web/domain/spaceTree.ts.
import type { Space } from '@kothai/api'

type Node = Pick<Space, 'id' | 'name' | 'parentId'>

export function spacePath<T extends Node>(spaces: T[], id: string): T[] {
  const byId = new Map(spaces.map(s => [s.id, s]))
  const path: T[] = []
  for (let at = byId.get(id); at; at = at.parentId ? byId.get(at.parentId) : undefined) path.unshift(at)
  return path
}

// "Travel / Japan": two sub-spaces can share a name.
export const spaceLabel = (spaces: Node[], id: string) =>
  spacePath(spaces, id)
    .map(s => s.name)
    .join(' / ')

// One whose parent is missing counts as top level, or nothing would show it.
export function childrenOf<T extends Node>(spaces: T[], parent?: string): T[] {
  const ids = new Set(spaces.map(s => s.id))
  return spaces
    .filter(s => (s.parentId && ids.has(s.parentId) ? s.parentId : undefined) === parent)
    .sort((a, b) => a.name.localeCompare(b.name))
}
