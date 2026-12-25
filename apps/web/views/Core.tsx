// Core.tsx — the Ask (core) view: headline, composer, live thread and chat
// history. What an answer looks like is Answer.tsx.
import { useState, useRef, useLayoutEffect } from 'react'
import { Icon } from '../components/icons'
import { ChatBar, ChatRow } from '../components/Chats'
import { Thread } from '../components/Thread'
import type { ChatSummary } from '@kothai/api'
import type { Citation, ThreadMsg, UIItem } from '../types'
import { Button } from '../ui/Button'
import { Tooltip } from '../ui/Tooltip'
import { SectionHeader } from '../ui/SectionHeader'

interface CoreViewProps {
  onKey: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void
  text: string
  setText: (s: string) => void
  sendQuestion: () => void
  taRef: React.RefObject<HTMLTextAreaElement | null>
  coreRef: React.RefObject<HTMLDivElement | null>
  thread: ThreadMsg[]
  jumpTo: (item: UIItem, passage: Citation | null) => void
  seeAll: (q: string) => void
  pendingImg: string | null
  onImageFile: (file: File | null | undefined) => void
  clearImg: () => void
  chatList: ChatSummary[]
  openChat: (c: ChatSummary) => void
  newChat: () => void
  deleteChat: (id: string) => void
  renameChat: (id: string, title: string) => void
  chatId: string | null
  chatTitle: string
  chatTotal: number
  loadMoreChats: () => void
  llmOff: boolean
  keywordOnly: boolean
  asking: boolean
  stopAsk: () => void
  warming: string
  undoFiled: (id: string) => Promise<void>
  navigate: (nav: string) => void
}

// The end of the thread, or, when its last answer is saves shown as cards, the
// question over them: at the end, the line about them and the best were gone.
function toLatest(el: HTMLElement) {
  const asked = el.lastElementChild?.querySelector('.shown') && [...el.querySelectorAll('.msg-user-row')].pop()
  el.scrollTop = asked
    ? el.scrollTop + asked.getBoundingClientRect().top - el.getBoundingClientRect().top - 16
    : el.scrollHeight
}

export function CoreView({
  onKey,
  text,
  setText,
  sendQuestion,
  taRef,
  coreRef,
  thread,
  jumpTo,
  seeAll,
  pendingImg,
  onImageFile,
  clearImg,
  chatList,
  openChat,
  newChat,
  deleteChat,
  renameChat,
  chatId,
  chatTitle,
  chatTotal,
  loadMoreChats,
  llmOff,
  keywordOnly,
  asking,
  stopAsk,
  warming,
  undoFiled,
  navigate,
}: CoreViewProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const hasThread = thread.length > 0

  // Autoscroll, chat-style: follow the newest message, but stop following the
  // moment the user scrolls up to re-read something. `stick` resets whenever
  // the thread empties (New chat), so opening a saved chat lands on its latest
  // exchange instead of its first — which is where the old one-shot
  // requestAnimationFrame left it, having scrolled on a frame where the thread
  // node was still zero-height.
  const stick = useRef(true)
  // Mirrored into state purely so the "jump to latest" pill can appear; the ref
  // stays the source of truth because the pinning below runs in layout effects
  // and observer callbacks, where a state read would be stale.
  const [pinned, setPinned] = useState(true)
  const setStick = (v: boolean) => {
    stick.current = v
    setPinned(v)
  }
  // "Scrolled up" has to mean a real gesture rather than any scroll event: a
  // cited preview's image lands after the answer commits and the composer
  // grows as it fills, and either makes the browser clamp scrollTop and fire a
  // scroll of its own. Reading `stick` from those would strand the view
  // mid-thread — the same symptom, one layer down.
  const gesture = useRef(0)
  const noteGesture = () => {
    gesture.current = Date.now()
  }
  const onThreadScroll = () => {
    const el = threadRef.current
    if (!el || Date.now() - gesture.current > 700) return
    setStick(el.scrollHeight - el.scrollTop - el.clientHeight < 80)
  }
  useLayoutEffect(() => {
    if (!hasThread) setStick(true)
  }, [hasThread])
  // The history menu goes from one chat to another with no empty thread in
  // between, and the next one opened wherever the last had been left. Not on
  // the first id a chat gets: that is its own answer landing under the reader.
  const shown = useRef(chatId)
  useLayoutEffect(() => {
    if (shown.current && chatId !== shown.current) setStick(true)
    shown.current = chatId
  }, [chatId])
  // Streaming rewrites the last message many times a second. This pin is
  // synchronous and cheap, and runs on every one of those commits; the
  // heavier machinery below only rebuilds when a message is added or removed.
  useLayoutEffect(() => {
    const el = threadRef.current
    if (el && stick.current) toLatest(el)
  }, [thread])

  useLayoutEffect(() => {
    const el = threadRef.current
    if (!el) return
    const pin = () => {
      if (stick.current) toLatest(el)
    }
    pin()

    // One pin is never enough: the thread keeps growing after this commit,
    // because the images inside cited previews decode late. Each signal below
    // covers a case the others miss, and none of them can be the only one —
    // a ResizeObserver alone looked right until it turned out its callbacks
    // never fire in some engines, leaving the view stranded mid-thread.

    // 1. A short frame loop, for layout that settles within a few frames.
    let raf = 0
    let until = Date.now() + 400
    const tick = () => {
      pin()
      if (Date.now() < until) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    // 2. Each preview image as it lands. `load` doesn't bubble, hence capture.
    const onLoad = () => {
      until = Date.now() + 300
      if (!raf) raf = requestAnimationFrame(tick)
      pin()
    }
    el.addEventListener('load', onLoad, true)

    // 3. The window changing shape — a rotation or a resize long after the
    //    settling window has closed.
    window.addEventListener('resize', pin)

    // 4. And the observer too, where it works: it is the only signal that
    //    catches the composer growing under the thread as the user types.
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(pin) : null
    ro?.observe(el)

    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('load', onLoad, true)
      window.removeEventListener('resize', pin)
      ro?.disconnect()
    }
  }, [thread.length])

  // Sending always pulls the view back to the bottom, however far up the user
  // had scrolled — their own message is the one thing they always want to see.
  const send = () => {
    setStick(true)
    sendQuestion()
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) setStick(true)
    onKey(e)
  }
  // Assign scrollTop rather than scrollTo({behavior:'smooth'}): the smooth
  // variant is a silent no-op in some engines, which left the pill hiding
  // itself without ever reaching the bottom. This is also the same motion the
  // pin above uses, so the two paths can't disagree.
  const jumpToLatest = () => {
    setStick(true)
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }
  return (
    <div className={`core${hasThread ? ' has-thread' : ''}`} ref={coreRef}>
      {!hasThread && (
        <div className="core-prompt">
          <h1>What do you want to find?</h1>
        </div>
      )}

      <div className="console">
        {hasThread && (
          <ChatBar
            id={chatId}
            title={chatTitle}
            recent={chatList}
            open={openChat}
            rename={renameChat}
            remove={deleteChat}
            newChat={newChat}
          />
        )}

        {hasThread && (
          <div className="thread-wrap">
            <div
              className="thread"
              ref={threadRef}
              onScroll={onThreadScroll}
              onWheel={noteGesture}
              onTouchMove={noteGesture}
              onPointerDown={noteGesture}
              role="log"
              aria-live="polite"
              aria-relevant="additions text"
              aria-label="Conversation"
            >
              <Thread {...{ thread, warming, jumpTo, seeAll, undoFiled, navigate }} />
            </div>
            {!pinned && (
              <Tooltip label="Latest">
                <Button
                  size="icon"
                  className="jump-latest"
                  onClick={jumpToLatest}
                  aria-label="Jump to the latest message"
                >
                  <Icon name="chevron" size={16} />
                </Button>
              </Tooltip>
            )}
          </div>
        )}

        {llmOff ? (
          <div className="ask-off">
            <span>Ask is off. No AI model is connected.</span>
            <Button onClick={() => navigate('settings:ai')}>Connect one</Button>
          </div>
        ) : (
          <div className="input-shell">
            {pendingImg && (
              <span className="attach-preview">
                <img src={pendingImg} alt="attachment" />
                <Tooltip label="Remove attached image">
                  <Button size="icon" className="attach-x" aria-label="Remove attached image" onClick={clearImg}>
                    <Icon name="close" size={10} stroke={2.4} />
                  </Button>
                </Tooltip>
              </span>
            )}
            <textarea
              ref={taRef}
              rows={1}
              value={text}
              disabled={llmOff}
              aria-label="Ask a question about your saves"
              placeholder={hasThread ? 'Ask a follow-up…' : 'Ask about your saves…'}
              onChange={e => setText(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={e => {
                const it = Array.from(e.clipboardData?.items || []).find(x => x.type.startsWith('image/'))
                if (it) {
                  e.preventDefault()
                  onImageFile(it.getAsFile())
                }
              }}
            />
            <input
              type="file"
              accept="image/*"
              ref={fileRef}
              style={{ display: 'none' }}
              onChange={e => {
                onImageFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <Tooltip label="Attach an image">
              <Button
                size="icon"
                tone="ghost"
                className="attach-btn"
                aria-label="Attach an image"
                onClick={() => fileRef.current?.click()}
              >
                <Icon name="image" size={17} />
              </Button>
            </Tooltip>
            {/* One control in one place: while an answer is in flight the send
              button becomes the way to abandon it, rather than a second button
              appearing next to a dead one. */}
            {asking ? (
              <Tooltip label="Stop generating">
                <Button size="icon" tone="solid" className="send-btn" aria-label="Stop generating" onClick={stopAsk}>
                  <Icon name="stop" size={18} />
                </Button>
              </Tooltip>
            ) : (
              <Tooltip label="Send">
                <Button
                  size="icon"
                  tone="solid"
                  className="send-btn"
                  aria-label="Send question"
                  disabled={llmOff || (!text.trim() && !pendingImg)}
                  onClick={send}
                >
                  <Icon name="send" size={18} />
                </Button>
              </Tooltip>
            )}
          </div>
        )}
        {/* It was the tail of the placeholder, which a phone cut off and typing hid. */}
        {keywordOnly && !llmOff && <p className="ask-note eyebrow">Keyword search only</p>}
      </div>

      {!hasThread && chatList.length > 0 && (
        <div className="recent">
          <SectionHeader>Recent chats</SectionHeader>
          <div className="chat-list">
            {chatList.map(c => (
              <ChatRow
                key={c.id}
                chat={c}
                active={c.id === chatId}
                open={openChat}
                rename={renameChat}
                remove={deleteChat}
              />
            ))}
          </div>
          {chatList.length < chatTotal && (
            <Button size="xs" tone="ghost" className="chat-more" onClick={loadMoreChats}>
              Show all <span className="meta">{chatTotal}</span>
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
