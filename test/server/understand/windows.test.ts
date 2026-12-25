// What is sent of a text too long to send whole (understand/windows.ts).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { paragraphsOf, transcriptOf } from '@kothai/api/transcript'
import { localModel, windowsOf } from '../../../apps/server/understand/windows.ts'

const GAP = '\n\n…\n\n'
const talk = (minutes: number) =>
  transcriptOf(
    Array.from({ length: minutes }, (_, i) => ({ at: i * 60, text: `Minute ${i} is spent on ${'words '.repeat(60)}` })),
  )

test('a text that fits is sent as it is', () => {
  assert.equal(windowsOf(talk(2), 5_000), talk(2))
})

test('a longer one gives its start, its middle and its end, in equal parts, each from a paragraph', () => {
  const text = talk(100)
  const out = windowsOf(text, 6_000)
  assert.ok(out.length <= 6_000 && out.length > 4_500, `${out.length}`)
  const parts = out.split(GAP)
  assert.equal(parts.length, 3)
  const minute = parts.map(p => paragraphsOf(p)[0].seconds / 60)
  assert.equal(minute[0], 0)
  assert.ok(minute[1] > 40 && minute[1] < 60, `${minute[1]}`)
  assert.ok(parts[2].includes('Minute 99'))
  for (const p of parts) assert.equal(paragraphsOf(p)[0].at, 0, 'no half paragraph opens a part')
})

test('a last paragraph longer than its part still gives the end of the text', () => {
  const text = `${talk(20)}\n\n[20:00] ${'long '.repeat(1_000)}zebra`
  assert.ok(windowsOf(text, 3_000).endsWith('zebra'))
})

test('a model on this machine or this network is a small one', () => {
  after(() => delete process.env.KOTHAI_AI_BASE_URL)
  const at = (url: string) => {
    process.env.KOTHAI_AI_BASE_URL = url
    return localModel()
  }
  for (const url of [
    'http://ollama:11434/v1',
    'http://host.docker.internal:11434/v1',
    'http://localhost:8000/v1',
    'http://192.168.1.20:8000/v1',
    'http://gpu-box.local:8000/v1',
  ])
    assert.equal(at(url), true, url)
  for (const url of ['https://api.openai.com/v1', 'https://api.anthropic.com/v1', 'https://api.groq.com/openai/v1'])
    assert.equal(at(url), false, url)
})
