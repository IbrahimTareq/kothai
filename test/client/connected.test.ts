import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whatWorks } from '../../apps/web/domain/connected.ts'

test('what works is said without naming a role or an embedding', () => {
  const all = whatWorks({ provider: 'OpenAI', pictures: true, search: true, missing: [] })
  assert.equal(
    all,
    'OpenAI reads and labels what you save, describes pictures and finds things by meaning when you ask.',
  )
  const claude = whatWorks({ provider: 'Claude', pictures: true, search: false, missing: [] })
  assert.match(
    claude,
    /^Claude reads and labels what you save and describes pictures\. Ask finds things by their words/,
  )
  assert.match(
    whatWorks({ provider: 'Ollama', pictures: false, search: false, missing: [] }),
    /^Ollama reads and labels what you save\. /,
  )
})
