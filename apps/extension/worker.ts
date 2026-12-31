import { chrome } from './browser.ts'
import { save, type Outcome, type SaveRequest } from './save.ts'

chrome.runtime.onMessage.addListener((message, _from, reply) => {
  save(message as SaveRequest).then(reply, (e: unknown) =>
    reply({ ok: false, why: 'refused', message: String(e) } satisfies Outcome),
  )
  return true // keeps the line open for the reply
})
