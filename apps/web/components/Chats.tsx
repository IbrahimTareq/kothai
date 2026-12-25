// Chats.tsx — a saved conversation, in the two places it is named: a row in the
// Ask page's list, and the bar over an open one. Renaming and confirming a
// delete happen in place in both: a modal for either would cost more attention
// than the action is worth.
import { useEffect, useRef, useState } from 'react'
import { Icon } from './icons'
import { relTime } from '../util/format'
import type { ChatSummary } from '@kothai/api'
import { Button } from '../ui/Button'
import { Confirm } from '../ui/Confirm'
import { Menu } from '../ui/Menu'
import { Tooltip } from '../ui/Tooltip'
import { chatPath } from '../app/router'

// How many the open chat's history menu lists before "All chats".
const RECENT = 5

type Mode = 'idle' | 'rename' | 'confirm'
type Chat = { id: string; title: string }
interface Actions {
  rename: (id: string, title: string) => void
  remove: (id: string) => void
}

// What stands where the title was while a chat is being renamed or deleted.
function Editing({
  chat,
  mode,
  rename,
  remove,
  done,
}: Actions & { chat: Chat; mode: 'rename' | 'confirm'; done: () => void }) {
  const [draft, setDraft] = useState(chat.title)
  const inputRef = useRef<HTMLInputElement>(null)
  // Leaving the input fires blur as well as whatever key caused it, and both
  // want to commit. This makes the second one a no-op.
  const settled = useRef(false)
  useEffect(() => inputRef.current?.select(), [])

  const settle = (commit: boolean) => {
    if (settled.current) return
    settled.current = true
    const next = draft.trim()
    if (commit && next && next !== chat.title) rename(chat.id, next)
    done()
  }

  if (mode === 'confirm')
    return (
      <Confirm
        inline
        compact
        danger
        question={`Delete “${chat.title}”?`}
        confirmLabel="Delete"
        onConfirm={() => {
          // The bar outlives the chat it deletes, and would open the next one
          // still asking.
          done()
          remove(chat.id)
        }}
        onCancel={done}
      />
    )
  return (
    <input
      ref={inputRef}
      className="chat-rename"
      value={draft}
      autoFocus
      aria-label={`Rename chat: ${chat.title}`}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => settle(true)}
      onKeyDown={e => {
        // Escape belongs to the rename here, not to the drawer listening
        // above for the same key — without this, cancelling a rename
        // closed the whole panel with it.
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          settle(e.key === 'Enter')
        }
      }}
    />
  )
}

function ChatMenu({ title, setMode }: { title: string; setMode: (m: Mode) => void }) {
  // Set once the menu has closed: Radix hands focus back to the trigger as it
  // closes, and that blurred the rename field the same tick it opened, which
  // committed it.
  const next = useRef<Mode>('idle')
  return (
    <Menu
      trigger={
        <Tooltip label="More">
          <Button size="icon" tone="ghost" className="chat-act" aria-label={`More actions: ${title}`}>
            <Icon name="more" size={16} />
          </Button>
        </Tooltip>
      }
      empty=""
      align="end"
      items={[
        { key: 'rename', label: 'Rename', onSelect: () => (next.current = 'rename') },
        { key: 'delete', label: 'Delete', onSelect: () => (next.current = 'confirm') },
      ]}
      onClosed={() => {
        setMode(next.current)
        next.current = 'idle'
      }}
    />
  )
}

export function ChatRow({
  chat,
  active,
  open,
  ...actions
}: Actions & { chat: ChatSummary; active: boolean; open: (c: ChatSummary) => void }) {
  const [mode, setMode] = useState<Mode>('idle')

  if (mode !== 'idle')
    return (
      <div className={`chat-row ${mode === 'rename' ? 'renaming' : 'confirming'}`}>
        <Editing {...{ chat, mode, ...actions }} done={() => setMode('idle')} />
      </div>
    )

  return (
    <div className={`chat-row${active ? ' active' : ''}`}>
      {/* Opens through a link under the row's menu, as a board card does
          (Cards.tsx): a button role holding buttons nests controls. */}
      <a
        className="chat-open"
        href={chatPath(chat.id)}
        aria-current={active ? 'page' : undefined}
        onClick={e => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return
          e.preventDefault()
          open(chat)
        }}
      >
        <span className="sr-only">{chat.title}</span>
      </a>
      {/* The title takes everything the time and one button leave. A row once
          held an icon, the meta and two buttons beside it, which on a phone
          gave the title 83px of 334: twelve characters, and these titles nearly
          all open "what content did I save about…". */}
      <span className="chat-title">
        {chat.title}
        {chat.item && <span className="chat-about">{chat.item.title}</span>}
      </span>
      <span className="chat-when meta">{relTime(Date.parse(chat.updatedAt))}</span>
      <ChatMenu title={chat.title} setMode={setMode} />
    </div>
  )
}

// Over an open conversation: the others, its name, what can be done to it, and
// a new one. Without it the only way from one chat to another was "New chat".
export function ChatBar({
  id,
  title,
  recent,
  open,
  newChat,
  ...actions
}: Actions & {
  id: string | null // null until the first answer has been saved
  title: string
  recent: ChatSummary[]
  open: (c: ChatSummary) => void
  newChat: () => void
}) {
  const [mode, setMode] = useState<Mode>('idle')
  // The bar is reused from one chat to the next: a delete left unanswered on
  // the last one must not ask about this one.
  useEffect(() => setMode('idle'), [id])

  return (
    <div className="chat-bar">
      <Menu
        trigger={
          <Tooltip label="Chat history" side="bottom">
            <Button size="icon" tone="ghost" aria-label="Chat history">
              <Icon name="history" size={16} />
            </Button>
          </Tooltip>
        }
        title="Recent chats"
        empty="No chats yet"
        items={[
          ...recent.slice(0, RECENT).map(c => ({
            key: c.id,
            label: c.title,
            trailing: <span className="meta">{relTime(Date.parse(c.updatedAt))}</span>,
            onSelect: () => open(c),
          })),
          { key: 'all', label: 'All chats', onSelect: newChat },
        ]}
      />
      {id && mode !== 'idle' ? (
        <Editing {...{ chat: { id, title }, mode, ...actions }} done={() => setMode('idle')} />
      ) : (
        <>
          <h1 className="chat-name">{title}</h1>
          {id && <ChatMenu title={title} setMode={setMode} />}
          <Tooltip label="New chat" side="bottom">
            <Button size="icon" tone="ghost" aria-label="New chat" onClick={newChat}>
              <Icon name="compose" size={16} />
            </Button>
          </Tooltip>
        </>
      )}
    </div>
  )
}
