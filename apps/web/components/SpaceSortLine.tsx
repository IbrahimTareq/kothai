// Under the Spaces title: what "Sort my saves" is doing or did, and the way back.
import { sortLine } from '@kothai/api/spaces'
import type { useSpaceSort } from '../data/useSpaceSort'
import { Button } from '../ui/Button'
import { Icon } from './icons'

export function SpaceSortLine({ sort, problem, start, undo, dismiss }: ReturnType<typeof useSpaceSort>) {
  if (!sort && !problem) return null
  return (
    <div className="sort-line" role="status">
      <span>{problem || (sort && sortLine(sort))}</span>
      {!problem && sort?.state === 'done' && sort.spaces.length > 0 && (
        <Button size="xs" onClick={undo}>
          Undo
        </Button>
      )}
      {!problem && sort?.state === 'failed' && (
        <Button size="xs" onClick={start}>
          Try again
        </Button>
      )}
      {sort?.state !== 'running' && (
        <Button size="icon" tone="ghost" aria-label="Dismiss" onClick={dismiss}>
          <Icon name="close" size={14} />
        </Button>
      )}
    </div>
  )
}
