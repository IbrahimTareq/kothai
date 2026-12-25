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

// The words heard in `audio`, '' for a silence, or null when the answer holds no
// text at all: whatever is there is no speech service.
export async function sendSpeech(
  baseUrl: string,
  audio: Blob,
  { name, model, ...opts }: { name: string; model: string } & Parameters<typeof postForm>[3],
): Promise<string | null> {
  const form = new FormData()
  form.set('file', audio, name)
  form.set('model', model)
  form.set('response_format', 'json')
  const res = await postForm(baseUrl, '/audio/transcriptions', form, { timeoutMs: TIMEOUTS.speech, ...opts })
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
      const audio = await openAsBlob(file)
      const price = speechPrice()
      return call('speech', ep, async () => {
        const text = await sendSpeech(ep.baseUrl, audio, {
          name: path.basename(file),
          model: modelName(),
          apiKey: ep.apiKey,
          costUsd: price === null ? null : (seconds / 60) * price,
        })
        if (text === null) throw new RemoteError('bad_response', 'The speech model answered with no text.')
        return text
      })
    },
  }
}
