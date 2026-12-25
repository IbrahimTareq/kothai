// Thread.tsx — the turns of a conversation: what was asked, and each answer or
// the state it is in. The Ask page's, and a save's own chat (AskItem.tsx).
import type { ReactElement } from 'react'
import type { Citation, ThreadMsg, UIItem } from '../types'
import { clockTime } from '../util/format'
import { AiAnswer } from './Answer'

export function Thread({
  thread,
  warming,
  jumpTo,
  seeAll,
  undoFiled,
  navigate,
  sources = true,
}: {
  thread: ThreadMsg[]
  warming?: string
  jumpTo: (item: UIItem, passage: Citation | null) => void
  seeAll?: (q: string) => void
  undoFiled?: (id: string) => Promise<void>
  navigate?: (nav: string) => void
  /** Whether answers show what they were drawn from: not when it is all one save. */
  sources?: boolean
}): ReactElement {
  return (
    <>
      {thread.map((m, i) =>
        m.role === 'user' ? (
          <div key={i} className="msg-user-row">
            <div className="msg-user">
              {m.img && <img className="msg-img" src={m.img} alt="attachment" />}
              {m.text}
            </div>
            {m.ts ? <div className="msg-time meta">{clockTime(m.ts)}</div> : null}
          </div>
        ) : (
          <div key={i} className="msg-ai">
            <div className="ai-body">
              {m.pending ? (
                <div className="thinking">
                  <span></span>
                  <span></span>
                  <span></span>
                  {warming && <span className="warming">{warming}</span>}
                </div>
              ) : m.failed || (m.stopped && !m.lead) ? (
                // Failed, or stopped before it said anything: a state,
                // not a reply, so none of the answer furniture applies.
                <div className={`msg-state${m.failed ? ' failed' : ''}`}>
                  <span>{m.failed ? m.lead : 'Stopped.'}</span>
                  {m.ts ? <span className="msg-time meta">{clockTime(m.ts)}</span> : null}
                </div>
              ) : (
                <AiAnswer {...{ m, jumpTo, seeAll, undoFiled, navigate, sources }} />
              )}
            </div>
          </div>
        ),
      )}
    </>
  )
}
