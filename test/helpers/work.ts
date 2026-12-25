// The whole background pipeline against a real in-memory library, with the
// network and the AI provider replaced: what a step test needs.
//
// Import this before any module under test: it installs the mocks.
import { mock } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { LinkMeta } from '../../apps/server/links/meta.ts'
import type { Provider } from '../../apps/server/ai/providers/types.ts'
import type { Role } from '../../apps/server/ai/roles.ts'
import type { Item, NewItem } from '../../apps/server/core/db/items.ts'
import type { Kind } from '../../apps/server/core/db/jobs.ts'
import type { Trigger } from '../../apps/server/ai/usage.ts'
import { provider } from './providers.ts'

// config.ts fixes the uploads directory when it is first imported.
process.env.KOTHAI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'kothai-work-'))
export const UPLOADS = path.join(process.env.KOTHAI_DATA_DIR, 'uploads')
mkdirSync(UPLOADS, { recursive: true })

export const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })
export const NOTHING: LinkMeta = { siteTitle: null, siteText: null, siteName: null, thumb: null }

// What the outside world answers. Swapped per test; reset() puts it back.
export const web = {
  page: async (_url: string, _id: string, _opts?: object): Promise<LinkMeta> => NOTHING,
  captions: async (_url: string): Promise<{ text: string | null; done: boolean }> => ({ text: null, done: true }),
  image: async (_url: string, _key: string): Promise<{ thumb: string; thumbRatio: number } | null> => null,
  // Anything that slips past the stand-ins below fails here, instead of quietly
  // asking a real site. A test that serves its own pictures answers it.
  net: async (url: string, _init?: RequestInit): Promise<Response> => {
    throw new Error(`a test reached for the network: ${url}`)
  },
}
const quiet = { ...web }

const ssrf = await import('../../apps/server/lib/ssrf.ts')
// The real guard, for a test whose web.net puts it in front of a local server.
export const guardedFetch = ssrf.safeFetch
mock.module('../../apps/server/lib/ssrf.ts', {
  namedExports: { ...ssrf, safeFetch: (url: string, init?: RequestInit) => web.net(url, init) },
})

const meta = await import('../../apps/server/links/meta.ts')
const youtube = await import('../../apps/server/links/youtube.ts')
const links = await import('../../apps/server/links/fetch.ts')
export const asked: string[] = [] // every link fetched, in order
mock.module('../../apps/server/links/meta.ts', {
  namedExports: {
    ...meta,
    fetchLinkMeta: (url: string, id: string, opts?: object) => {
      asked.push(url)
      return web.page(url, id, opts)
    },
  },
})
mock.module('../../apps/server/links/youtube.ts', {
  namedExports: { ...youtube, fetchYouTubeCaptions: (url: string) => web.captions(url) },
})
mock.module('../../apps/server/links/fetch.ts', {
  namedExports: { ...links, saveThumb: (url: string, key: string) => web.image(url, key) },
})

const open = await import('../../apps/server/core/db/open.ts')
const items = await import('../../apps/server/core/db/items.ts')
const jobs = await import('../../apps/server/core/db/jobs.ts')
const { progress } = await import('../../apps/server/core/db/job-progress.ts')
const runner = await import('../../apps/server/core/jobs.ts')
const ai = await import('../../apps/server/ai/index.ts')
const { startWork } = await import('../../apps/server/understand/index.ts')

// What the models were asked, and what they answer.
export const model = {
  on: { llm: true, embed: true, vision: true } as Record<Role, boolean>,
  classify: (async () => ({
    type: 'link',
    category: 'Labelled',
    title: 'Labelled title',
    summary: 'S',
    tags: ['topic'],
  })) as Provider['classify'],
  embed: (async () => [1, 0, 0]) as Provider['embedText'],
  describe: (async () => 'what the picture shows') as Provider['describeImage'],
  points: (async () => ['One.', 'Two.', 'Three.']) as Provider['keyPoints'],
  extract: (async () => ({ items: [], imageText: null })) as Provider['extract'],
}
const usual = { ...model }
export const calls = {
  classify: [] as Parameters<Provider['classify']>[0][],
  embed: [] as string[],
  describe: [] as Parameters<Provider['describeImage']>[0][],
  points: [] as string[],
  extract: [] as Parameters<Provider['extract']>[0][],
}

export let u = ''
export async function reset(): Promise<void> {
  await runner.stopJobs()
  Object.assign(web, quiet)
  Object.assign(model, usual, { on: { llm: true, embed: true, vision: true } })
  asked.length = 0
  for (const list of Object.values(calls)) list.length = 0
  open._useMemoryDb()
  u = open.ownerId()
  ai._reset()
  await ai.initProvider(
    {},
    {
      load: () =>
        provider({
          available: () => true,
          roleEnabled: role => model.on[role],
          classify: args => {
            calls.classify.push(args)
            return model.classify(args)
          },
          embedText: (text, opts) => {
            calls.embed.push(text)
            return model.embed(text, opts)
          },
          describeImage: args => {
            calls.describe.push(args)
            return model.describe(args)
          },
          keyPoints: text => {
            calls.points.push(text)
            return model.points(text)
          },
          extract: args => {
            calls.extract.push(args)
            return model.extract(args)
          },
        }),
    },
  )
}

export const add = (item: Partial<NewItem> = {}): Item =>
  items.addItem(u, { type: 'link', url: 'https://example.com/a', title: 'placeholder', ...item })
export const queue = (id: string, kind: Kind, reason: Trigger = 'save') =>
  jobs.queue(u, id, kind, { priority: jobs.PRIORITY.now, reason })
export function get(id: string): Item {
  const item = items.getItem(u, id)
  assert.ok(item, `item ${id} is gone`)
  return item
}

// Runs everything that is due, to the end of every chain, then stops.
export async function work({ now = Date.now }: { now?: () => number } = {}): Promise<void> {
  startWork({ now })
  const due = () =>
    Number(
      open
        .db()
        .prepare("SELECT count(*) AS n FROM jobs WHERE state = 'running' OR (state = 'waiting' AND run_after <= ?)")
        .get(now())?.n,
    )
  for (let i = 0; due(); i++) {
    assert.ok(i < 2_000, `work never ended: ${JSON.stringify(progress(u))}`)
    await new Promise(r => setTimeout(r, 2))
  }
  await runner.stopJobs()
}

// One new item taken all the way through.
export async function process1(item: Partial<NewItem> = {}, kind: Kind = 'fetch', reason: Trigger = 'save') {
  const { id } = add(item)
  queue(id, kind, reason)
  await work()
  return get(id)
}
export const jobsLeft = () =>
  open
    .db()
    .prepare('SELECT kind, state, attempts FROM jobs ORDER BY id')
    .all()
    .map(r => `${r.kind} ${r.state} ${r.attempts}`)
