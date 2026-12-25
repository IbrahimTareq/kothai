// Under what an answer says it filed: the way to where it went, and back. Over
// the cards, not after them: twenty-four are three screens long.
import { useState } from 'react'
import type { Did } from '@kothai/api'
import { Button } from '../ui/Button'

export function DidLine({
  did,
  undoFiled,
  navigate,
}: {
  did: Did
  undoFiled: (id: string) => Promise<void>
  navigate: (nav: string) => void
}) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  if (did.undone)
    return (
      <div className="did-line" role="status">
        <span className="msg-stopped-tag">Undone</span>
      </div>
    )
  const undo = () => {
    setState('busy')
    undoFiled(did.id).then(
      () => setState('idle'),
      () => setState('failed'),
    )
  }
  return (
    <div className="did-line">
      {did.spaces.map(s => (
        <Button key={s.id} size="xs" tone="ghost" onClick={() => navigate(`space:${s.id}`)}>
          Open {s.name}
        </Button>
      ))}
      <Button size="xs" tone="ghost" disabled={state === 'busy'} onClick={undo}>
        {state === 'failed' ? 'Couldn’t undo. Try again' : 'Undo'}
      </Button>
    </div>
  )
}
