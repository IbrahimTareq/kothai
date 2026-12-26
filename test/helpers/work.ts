// The whole background pipeline against a real in-memory library, with the
// network and the AI provider replaced: what a step test needs.
//
// Import this before any module under test: it installs the mocks.
import { mock } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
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

// An episode's sound. Downloads write a file, a cut writes a piece for each of
// `pieces`: what the job does with them is what is under test.
const saveSound = (dir: string) => {
  const file = path.join(dir, 'audio')
  writeFileSync(file, 'ID3 the sound of it')
  return file
}
export const sound = {
  download: async (_url: string, dir: string): Promise<string> => saveSound(dir),
  youtube: async (_id: string, dir: string): Promise<string> => saveSound(dir),
  pieces: [{ at: 0, seconds: 40 }],
}
const usualSound = { ...sound }
export const asksForSound: string[] = [] // every download, in order
const audioLib = await import('../../apps/server/lib/audio.ts')
mock.module('../../apps/server/lib/audio.ts', {
  namedExports: {
    ...audioLib,
    downloadAudio: (url: string, dir: string) => {
      asksForSound.push(url)
      return sound.download(url, dir)
    },
    cutAudio: async (_file: string, dir: string) =>
      sound.pieces.map((p, i) => {
        const file = path.join(dir, `p-${String(i).padStart(4, '0')}.mp3`)
        writeFileSync(file, `piece ${i}`)
        return { file, ...p }
      }),
  },
})
const ytdlp = await import('../../apps/server/lib/ytdlp.ts')
mock.module('../../apps/server/lib/ytdlp.ts', {
  namedExports: {
    ...ytdlp,
    downloadYouTubeAudio: (id: string, dir: string) => {
      asksForSound.push(`youtube ${id}`)
      return sound.youtube(id, dir)
    },
  },
})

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
  namedExports: {
    ...links,
    saveThumb: (url: string, key: string) => web.image(url, key),
    // Loaded with the real guard before the stand-in above: a film's lookup
    // left for the real service.
    get: async (url: string) => {
      const res = await web.net(url)
      if (!res.ok) throw httpError(res.status)
      return res
    },
  },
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
  on: { llm: true, embed: true, vision: true, speech: false } as Record<Role, boolean>,
  classify: (async () => ({
    type: 'link',
    category: 'Labelled',
    title: 'Labelled title',
    summary: 'S',
    tags: ['topic'],
  })) as Provider['classify'],
  embed: (async () => [1, 0, 0]) as Provider['embedText'],
  look: (async () => 'What the picture says.') as Provider['describeImage'],
  points: (async () => ['One.', 'Two.', 'Three.']) as Provider['keyPoints'],
  extract: (async () => ({ items: [], imageText: null })) as Provider['extract'],
  rerank: (async (_question, all) => all.map(c => c.n)) as Provider['rerank'],
  pick: (async () => []) as Provider['pickSpaces'],
  sort: (async (_spaces, saves) => saves.map(() => [])) as Provider['sortSaves'],
  transcribe: (async ({ file }) => `Said in ${path.basename(file, '.mp3')}.`) as Provider['transcribe'],
  perMinute: null as number | null,
}
const usual = { ...model }
export const calls = {
  classify: [] as Parameters<Provider['classify']>[0][],
  embed: [] as string[],
  look: [] as string[],
  points: [] as string[],
  transcribe: [] as string[],
  extract: [] as Parameters<Provider['extract']>[0][],
  rerank: [] as Parameters<Provider['rerank']>[1][],
  sort: [] as Parameters<Provider['sortSaves']>[],
}

export let u = ''
export async function reset(): Promise<void> {
  await runner.stopJobs()
  Object.assign(web, quiet)
  Object.assign(sound, usualSound)
  asksForSound.length = 0
  Object.assign(model, usual, { on: { llm: true, embed: true, vision: true, speech: false } })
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
            calls.look.push(path.basename(args.absPath))
            return model.look(args)
          },
          keyPoints: text => {
            calls.points.push(text)
            return model.points(text)
          },
          speechPrice: () => model.perMinute,
          transcribe: args => {
            calls.transcribe.push(path.basename(args.file))
            return model.transcribe(args)
          },
          extract: args => {
            calls.extract.push(args)
            return model.extract(args)
          },
          pickSpaces: args => model.pick(args),
          sortSaves: (...args) => {
            calls.sort.push(args)
            return model.sort(...args)
          },
          rerank: (question, all) => {
            calls.rerank.push(all)
            return model.rerank(question, all)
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
  // By the clock and generous: 2,000 turns were about 4 s, and CI needs longer than
  // that to draw the 40 pages of a scan.
  const giveUp = performance.now() + 30_000
  while (due()) {
    assert.ok(performance.now() < giveUp, `work never ended: ${JSON.stringify(progress(u))}`)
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
