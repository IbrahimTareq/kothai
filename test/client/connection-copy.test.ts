// What Settings says about where each role runs. Source checks, like the rest of
// test/client: the views have no render harness.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = (path: string) => readFileSync(new URL(`../../apps/web/${path}`, import.meta.url), 'utf8')

// Claude for chat with search on a service of its own: the menu offered "Use
// api.anthropic.com for embeddings", which turned embeddings off.
test('Settings never offers a chat-only main service for search by meaning', () => {
  const panel = src('components/settings/AdvancedAi.tsx')
  assert.match(panel, /job === 'embed' && !main\.servesEmbeddings/)
  assert.match(panel, /job === 'speech' && !main\.servesSpeech/)
  assert.match(panel, /!mainLacks\(job\) &&/)
})

// With KOTHAI_AI_*_BASE_URL set, every endpoint route answers 409 env_managed:
// Change and Disconnect could only fail, under copy saying the key was stored on
// this machine.
test('the Connection panel is read-only when env vars set the endpoint, and says which one to set', () => {
  const panel = src('components/settings/ConnectionPanel.tsx')
  assert.match(panel, /const env = cfg\.source === 'env'/)
  assert.match(panel, /action=\{\s*!env &&/, 'no actions in env mode')
  assert.match(panel, /!env &&\s*!served &&\s*addable &&/, 'nor an offer of a second service')
  assert.match(panel, /location\.hash === '#connect' && cfg\.source !== 'env'/, 'nor the banner link opening the field')
  assert.match(panel, /Set by KOTHAI_AI_\* environment variables\./)
  assert.match(panel, /To use a separate embeddings endpoint, set KOTHAI_AI_EMBED_BASE_URL\./)
  assert.match(src('components/settings/AdvancedAi.tsx'), /\{!env && \(/)
  assert.match(src('views/FirstRun.tsx'), /if \(cfg\?\.source === 'env'\)/, 'nor does first run ask for a key')
})

// The model column showed the stored name while KOTHAI_AI_<ROLE>_MODEL won.
test('Settings shows the model env pins, read-only and naming the variable', () => {
  const picker = src('components/settings/ModelPicker.tsx')
  assert.match(picker, /readOnly[\s\S]{0,160}value=\{envSet\}/)
  assert.match(picker, /Set by <code>\{`KOTHAI_AI_\$\{role\.toUpperCase\(\)\}_MODEL`\}/)
  assert.match(src('components/settings/AdvancedAi.tsx'), /envSet=\{cfg\.envModels\[role\]\}/)
})

// With Claude connected and no search by meaning, Change and Add search by
// meaning both warned that everything would be indexed "again" and that Ask
// would lose meaning "until that is done": there was no index to lose.
test('the Connection panel warns of indexing again only when a search service is being replaced', () => {
  const panel = src('components/settings/ConnectionPanel.tsx')
  assert.match(panel, /open === 'shared' && configured && !noSearch && cfg\.endpoints\.embed\.inherited && \(/)
  assert.match(panel, /open === 'embed' && \(\s*<p className="conn-warn">\s*Kothai will index everything you’ve saved/)
})
