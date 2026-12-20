// One server's worth of background work, as its own process so a test can kill
// it: an import of N links on a real library file, with the web and the models
// faked. Every call it makes to either is appended to a log.
//
//   node worker.ts <library.db> <log> <how many to import, or 0>
import { appendFileSync } from 'node:fs'
import { model, web } from './work.ts'
import { provider } from './providers.ts'

// After work.ts has run, not beside it: a static import is loaded first, and
// the real web would have been in place before its stand-in was.
const { initProvider } = await import('../../apps/server/ai/index.ts')
const { addItem } = await import('../../apps/server/core/db/items.ts')
const { progress } = await import('../../apps/server/core/db/job-progress.ts')
const { PRIORITY, queue } = await import('../../apps/server/core/db/jobs.ts')
const { openLibrary, ownerId, transaction } = await import('../../apps/server/core/db/open.ts')
const { stopJobs } = await import('../../apps/server/core/jobs.ts')
const { startWork } = await import('../../apps/server/understand/index.ts')

const [, , file, log, count] = process.argv
const asked = async (what: string) => {
  appendFileSync(log, `${what}\n`)
  await new Promise(r => setTimeout(r, 5))
}
openLibrary(file)
const u = ownerId()
web.page = async url => {
  await asked(`fetch ${url}`)
  return { siteTitle: `Title of ${url}`, siteDesc: null, siteName: null, thumb: null }
}
await initProvider(
  {},
  {
    load: () =>
      provider({
        roleEnabled: role => role === 'llm',
        classify: async args => {
          await asked(`label ${args.text.split('\n')[0]}`)
          return model.classify(args)
        },
      }),
  },
)
transaction(() => {
  for (let i = 0; i < Number(count); i++) {
    const { id } = addItem(u, { type: 'link', url: `https://example.com/${i}`, title: 'placeholder' })
    queue(u, id, 'fetch', { priority: PRIORITY.bulk, reason: 'import' })
  }
})
startWork()
console.log('started')
while (progress(u).waiting + progress(u).running) await new Promise(r => setTimeout(r, 5))
await stopJobs()
console.log('done')
