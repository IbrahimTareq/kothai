// AskItem.tsx — a chat about the open save, where its tags and note are
// otherwise: the save stays on the stage beside it, and a citation moves that
// instead of going anywhere. The same chat as Ask's (useChat.ts), kept to one
// save by the server, and among Ask's own chats afterwards.
import { useLayoutEffect, useRef } from 'react'
import type { ReactElement } from 'react'
import { useChat } from '../data/useChat'
import type { Citation, UIItem } from '../types'
import { Button } from '../ui/Button'
import { Textarea } from '../ui/Input'
import { Tooltip } from '../ui/Tooltip'
import { ChatRow } from './Chats'
import { Icon } from './icons'
import { Thread } from './Thread'

export function AskItem({
  item,
  onCite,
  onClose,
}: {
  item: UIItem
  onCite: (passage: Citation) => void
  onClose: () => void
}): ReactElement {
  const chat = useChat('core', item.id)
  const { thread, chatList, asking } = chat
  const box = useRef<HTMLDivElement>(null)
  // The newest words stay in view, unless the reader has gone back up.
  const stick = useRef(true)
  useLayoutEffect(() => {
    if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight
  })
  const send = () => {
    stick.current = true
    chat.sendQuestion()
  }
  return (
    <section className="ask-item" aria-label="Ask about this">
      <div className="ask-item-bar">
        <h2 className="chat-name">Ask about this</h2>
        {thread.length > 0 && (
          <Tooltip label="New chat" side="bottom">
            <Button size="icon" tone="ghost" aria-label="New chat" onClick={chat.newChat}>
              <Icon name="compose" size={16} />
            </Button>
          </Tooltip>
        )}
        <Button size="xs" tone="ghost" aria-label="Close chat" onClick={onClose}>
          Done
        </Button>
      </div>
      <div
        className="ask-item-thread"
        ref={box}
        role="log"
        aria-live="polite"
        aria-label="Conversation"
        onScroll={e => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
      >
        {thread.length ? (
          <Thread thread={thread} jumpTo={(_, passage) => passage && onCite(passage)} sources={false} />
        ) : (
          chatList.map(c => (
            <ChatRow
              key={c.id}
              chat={{ ...c, item: null }}
              active={false}
              open={chat.openChat}
              rename={chat.renameChat}
              remove={chat.deleteChat}
            />
          ))
        )}
      </div>
      <div className="ask-item-box">
        <Textarea
          ref={chat.taRef}
          rows={1}
          autoFocus
          value={chat.text}
          aria-label="Ask a question about this save"
          placeholder={thread.length ? 'Ask a follow-up…' : 'Ask a question…'}
          onChange={e => chat.setText(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey) stick.current = true
            chat.onKey(e)
          }}
        />
        <Tooltip label={asking ? 'Stop generating' : 'Send'}>
          <Button
            size="icon"
            tone="solid"
            className="send-btn"
            aria-label={asking ? 'Stop generating' : 'Send question'}
            disabled={!asking && !chat.text.trim()}
            onClick={asking ? chat.stopAsk : send}
          >
            <Icon name={asking ? 'stop' : 'send'} size={18} />
          </Button>
        </Tooltip>
      </div>
    </section>
  )
}
