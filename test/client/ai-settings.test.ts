// Settings' AI page, mounted for real with Claude connected: what does each job,
// and a way to add a service for the ones nothing does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHTML } from 'linkedom'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Node strips types but not JSX and wants extensions (see gist.test.ts).
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL?.includes('/apps/web/'))
      for (const ext of ['.tsx', '.ts']) {
        const url = new URL(specifier + ext, context.parentURL)
        if (existsSync(url)) return next(url.href, context)
      }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context)
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX },
    })
    return { format: 'module', source: outputText, shortCircuit: true }
  },
})

const { document } = parseHTML('<div id="root"></div>')
Object.assign(globalThis, {
  window: globalThis,
  document,
  location: { hash: '', pathname: '/settings/ai' },
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { ConnectionPanel } = await import('../../apps/web/components/settings/ConnectionPanel.tsx')

const at = (providerId: string | null) => ({ configured: !!providerId, host: null, inherited: true, providerId })
const claude = {
  source: 'file',
  catalogue: [{ id: 'claude', label: 'Claude', servesEmbeddings: false, servesSpeech: false, keyPrefixes: [] }],
  endpoint: at('claude'),
  endpoints: { llm: at('claude'), vision: at('claude'), embed: at(null), speech: at(null) },
  models: { llm: 'claude-haiku-5-5', vision: 'claude-haiku-5-5', embed: '', speech: '' },
  envModels: {},
}
async function rows(cfg: object) {
  const root = createRoot(document.querySelector('#root') as unknown as Element)
  const props = { cfg, onChanged: () => {} } as unknown as Parameters<typeof ConnectionPanel>[0]
  await act(async () => root.render(createElement(ConnectionPanel, props)))
  const jobs = [...document.querySelectorAll('.conn-job')].map(row => [
    row.querySelector('.settings-row-title')?.textContent,
    row.querySelector('.conn-model')?.textContent ?? null,
    row.querySelector('.settings-row-action button')?.textContent ?? null,
  ])
  const tips = [...document.querySelectorAll('.settings-tip')].map(b => b.getAttribute('aria-label'))
  await act(async () => root.unmount())
  return { jobs, tips }
}

// Speech was only under Advanced, so that Claude does none of it came out as a
// video with no transcript.
test('each job says which model does it, or offers a service that can', async () => {
  const { jobs, tips } = await rows(claude)
  assert.deepEqual(jobs, [
    ['Reading and answers', 'claude-haiku-5-5', null],
    ['Pictures', 'claude-haiku-5-5', null],
    ['Search by meaning', null, 'Add a service'],
    ['Transcripts', null, 'Add a service'],
  ])
  assert.ok(tips.includes('About Transcripts'), 'and what it is for')
})

test('set by the environment, nothing is offered that could only fail', async () => {
  const { jobs } = await rows({ ...claude, source: 'env' })
  assert.deepEqual(
    jobs.map(([, , offer]) => offer),
    [null, null, null, null],
  )
})

test('with nothing connected, no jobs are listed', async () => {
  assert.deepEqual((await rows({ ...claude, endpoint: at(null) })).jobs, [])
})
