import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modelMark } from '../../apps/web/domain/modelMark.ts'

test("a model wears its maker's mark, else its service's", () => {
  assert.equal(modelMark('claude-haiku-5-5', 'claude'), 'claude')
  assert.equal(modelMark('gpt-6-luna', 'openai'), 'openai')
  assert.equal(modelMark('text-embedding-3-small', 'openai'), 'openai')
  // OpenRouter sells other people's, and names whose.
  assert.equal(modelMark('anthropic/claude-haiku-5-5', 'openrouter'), 'claude')
  assert.equal(modelMark('google/gemini-3.5-flash-lite', 'openrouter'), 'gemini')
  assert.equal(modelMark('meta-llama/llama-4', 'openrouter'), 'openrouter')
  assert.equal(modelMark('llama3.2:3b', 'ollama-local'), 'ollama-local')
  // An address of someone's own is no service we know.
  assert.equal(modelMark('qwen3:8b', null), 'web')
})
