// Turning audio into text: the one request every speech service takes, OpenAI's
// POST /audio/transcriptions. Only the text is read from the answer. The one
// OpenAI model that also returned times goes on 2027-02-26, so the audio is cut
// first and a piece's time is where it was cut (lib/audio.ts).
import { openAsBlob } from 'node:fs'
import path from 'node:path'
import type { createGate } from './remote-gate.ts'
import type { RemoteEndpoint } from './remote-endpoint.ts'
import { postForm, RemoteError, TIMEOUTS } from './remote-http.ts'
import type { TranscribeArgs } from './types.ts'

export function speechForm(audio: Blob, name: string, model: string): FormData {
  const form = new FormData()
  form.set('file', audio, name)
  form.set('model', model)
  form.set('response_format', 'json')
  return form
}

// The text, or null when the answer holds none. A silence is an empty text.
export const heard = (res: unknown): string | null => {
  const text = typeof res === 'object' && res !== null && 'text' in res ? res.text : null
  return typeof text === 'string' ? text.trim() : null
}

export function createSpeech(
  { guard, call }: Pick<ReturnType<typeof createGate>, 'guard' | 'call'>,
  { speechPrice: known }: RemoteEndpoint,
  modelName: () => string,
) {
  const speechPrice = () => (known && known.model === modelName() ? known.perMinute : null)
  return {
    speechPrice,
    async transcribe({ file, seconds }: TranscribeArgs): Promise<string> {
      const ep = guard('speech')
      const form = speechForm(await openAsBlob(file), path.basename(file), modelName())
      const price = speechPrice()
      return call('speech', ep, async () => {
        const res = await postForm(ep.baseUrl, '/audio/transcriptions', form, {
          apiKey: ep.apiKey,
          timeoutMs: TIMEOUTS.speech,
          costUsd: price === null ? null : (seconds / 60) * price,
        })
        const text = heard(res)
        if (text === null) throw new RemoteError('bad_response', 'The speech model answered with no text.')
        return text
      })
    },
  }
}
