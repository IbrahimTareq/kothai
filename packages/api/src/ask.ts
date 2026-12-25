import type { ApiError, Item, Shown } from './types.ts'

export interface AskListener {
  // Heard again, with `show`, when the saves turn out to be the answer.
  onSources?: (items: Item[], show?: Shown) => void
  onDelta?: (text: string) => void
}

// Reads an answer as it is written. Resolves once it is complete, with the chat
// it was recorded in, or with what went wrong after it had begun: the status
// line has already gone out as 200 by then.
export async function readAnswer(
  body: ReadableStream<Uint8Array>,
  on: AskListener,
): Promise<{ chatId: string; failure?: Partial<ApiError> }> {
  const reader = body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  let chatId = ''
  let failure: Partial<ApiError> | undefined
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return { chatId, failure }
    buf += dec.decode(value, { stream: true })
    // Frames are \n\n-delimited and a chunk can split one anywhere, so only
    // whole frames are consumed and the remainder stays buffered.
    for (let cut = buf.indexOf('\n\n'); cut >= 0; cut = buf.indexOf('\n\n')) {
      const frame = buf.slice(0, cut)
      buf = buf.slice(cut + 2)
      const event = /^event: (.*)$/m.exec(frame)?.[1]
      const raw = /^data: (.*)$/m.exec(frame)?.[1]
      if (!event || raw == null) continue
      let d: { sources?: Item[]; show?: Shown; text?: string; chatId?: string } & Partial<ApiError>
      try {
        d = JSON.parse(raw)
      } catch {
        continue
      }
      if (event === 'sources') on.onSources?.(d.sources ?? [], d.show)
      else if (event === 'delta') {
        if (d.text) on.onDelta?.(d.text)
      } else if (event === 'done') chatId = d.chatId ?? ''
      else if (event === 'error') failure = d
    }
  }
}
