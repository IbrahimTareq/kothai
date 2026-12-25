import type { Item, Shown } from '@kothai/api'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useAccount } from './account'

export interface Turn {
  key: string
  question: string
  answer: string
  sources: Item[]
  show?: Shown // the sources are the answer
  state: 'waiting' | 'writing' | 'done' | 'stopped' | 'failed'
  error?: string
}
// Tokens land on a timer: one render each would redraw the whole chat hundreds
// of times for a single answer.
const FLUSH_MS = 60

// One conversation. `id` is 'new' until its first answer is recorded. `item`: the
// one save it is about.
export function useChat(id: string, item?: string) {
  const { api } = useAccount()
  const client = useQueryClient()
  const [asked, setAsked] = useState<Turn[]>([])
  const chatId = useRef(id === 'new' ? null : id)
  const stop = useRef<AbortController | null>(null)

  const saved = useQuery({
    queryKey: ['chat', id],
    enabled: id !== 'new',
    // Read once: what is asked after that is held in `asked`, and a refetch
    // would show those turns twice.
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    queryFn: async () => {
      const { chat } = await api.chat(id)
      const turns: Turn[] = []
      chat.messages.forEach((m, i) => {
        if (m.role === 'user')
          turns.push({ key: `s${i}`, question: m.text || 'A picture', answer: '', sources: [], state: 'done' })
        else {
          const turn = turns.at(-1)
          if (turn) Object.assign(turn, { answer: m.text, sources: m.sources, show: m.show })
        }
      })
      return { title: chat.title, turns, about: chat.item }
    },
  })

  // A space made or a tag added is on every other screen too.
  const moved = () => {
    for (const key of ['spaces', 'items']) client.invalidateQueries({ queryKey: [key] })
  }
  const [undone, setUndone] = useState<string[]>([])
  // Throws when it could not be, for the button to say so.
  const undo = async (id: string) => {
    await api.undoFiled(id)
    setUndone(all => [...all, id])
    moved()
  }

  const ask = async (question: string) => {
    if (stop.current) return
    const abort = new AbortController()
    stop.current = abort
    const key = `a${Date.now()}`
    // One that failed gives way to its retry.
    setAsked(all => [
      ...all.filter(t => !(t.state === 'failed' && t.question === question)),
      { key, question, answer: '', sources: [], state: 'waiting' },
    ])
    const patch = (p: Partial<Turn>) => setAsked(all => all.map(t => (t.key === key ? { ...t, ...p } : t)))
    let answer = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const done = await api.ask(
        { question, chatId: chatId.current, ...(item && { itemId: item }) },
        {
          onSources: (sources, show) => {
            patch({ sources, show })
            if (show?.did) moved()
          },
          onDelta: text => {
            answer += text
            timer ??= setTimeout(() => {
              timer = undefined
              patch({ answer, state: 'writing' })
            }, FLUSH_MS)
          },
        },
        abort.signal,
      )
      clearTimeout(timer)
      if (done.chatId) chatId.current = done.chatId
      patch({ answer, state: 'done' })
      client.invalidateQueries({ queryKey: ['chats'] })
    } catch (e) {
      clearTimeout(timer)
      // What it managed to say stays: it was already being read.
      if (abort.signal.aborted) patch({ answer, state: 'stopped' })
      else patch({ answer, state: 'failed', error: e instanceof Error ? e.message : 'Something went wrong' })
    } finally {
      stop.current = null
    }
  }

  const turns = [...(saved.data?.turns ?? []), ...asked]
  const busy = asked.some(t => t.state === 'waiting' || t.state === 'writing')
  return {
    saved,
    title: saved.data?.title ?? asked[0]?.question,
    // Every answer is from it, so none says what it is from.
    aboutOne: !!(item || saved.data?.about),
    turns,
    ask,
    undo,
    undone,
    // Only the button stops it. Leaving the screen does not: the answer goes on
    // and is in the chat list when it is done.
    stop: busy ? () => stop.current?.abort() : undefined,
  }
}
