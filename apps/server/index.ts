// Kothai backend entry — boots the inference provider and HTTP server.
import { PORT, PASSWORD, setAiCredentials } from './config.ts'
import { readCredentials } from './data/credentials.ts'

const { createServer } = await import('./router.ts')
const ai = await import('./ai/index.ts')
const store = await import('./data/notes.ts')
const chats = await import('./data/chats.ts')
const settings = await import('./data/settings.ts')
const enrich = await import('./ai/enrich.ts')
const reembed = await import('./ai/reembed.ts')
// For its side effect: re-queues what an endpoint outage cost once it is back.
await import('./ai/recovery.ts')
const collections = await import('./data/collections.ts')
const tagvocab = await import('./data/tagvocab.ts')
const telegram = await import('./telegram/index.ts')
const { startUsageLog, withTrigger } = await import('./ai/usage.ts')
const { shrinkStoredThumbs } = await import('./links/fetch.ts')

const server = createServer()

await store.load()
await chats.load()
await settings.load()
await collections.load()
const hadTagRegistry = await tagvocab.load()
// Before the provider starts: it reads each role's endpoint from config at
// init, so loading the credential later would boot every role with none.
setAiCredentials(readCredentials())
await ai.initProvider(settings.getRemote())
// Before the first model call: the boot sweeps below are the first thing to
// make one. Off until here, so tests and scripts never write usage rows.
await startUsageLog()
// After the stores are open: an update can arrive and be saved within
// milliseconds of the first poll returning. And after the provider and the
// usage log: a saved link is enriched at once, roleEnabled throws until
// initProvider has run, and a model call before the log starts goes unrecorded.
const telegramActive = telegram.startTelegramCapture()
withTrigger('boot', () => enrich.queueMetaBackfill())
// In the background, one file at a time: a first run on a big library takes a while.
shrinkStoredThumbs().catch(e => console.error('[thumb] stored-thumbnail sweep failed:', e))
// Vectors built under an older embedding recipe (different task prefixes, or
// a different set of note fields) are not comparable with new ones, so a
// changed recipe re-embeds the library once, in the background, on the same
// job queue as everything else. Vectors from the removed on-device model and
// vectors from an endpoint's model live in different spaces too, so a library
// still holding the former is invalidated just as thoroughly. One sweep covers
// both (see reembed.queueOwedReembed).
const reembedding = reembed.queueOwedReembed()
if (settings.isConfigured()) {
  if (!hadTagRegistry && ai.roleEnabled('embed')) {
    withTrigger('boot', () =>
      enrich.queueJob(async () => {
        await tagvocab.rebuildFromNotes(store.allNotes())
      }),
    )
  }
}
// Daily backups into data/backups (apps/server/backups.ts): checked hourly, the
// first time a minute after boot rather than during the boot sweeps.
const { backupIfDue } = await import('./backups.ts')
setTimeout(backupIfDue, 60_000).unref()
setInterval(backupIfDue, 60 * 60 * 1000).unref()
server.listen(PORT, () => {
  // The port it got, not the one asked for: PORT=0 lets the system pick a free one.
  const at = server.address()
  console.log(`\n  📒 Kothai running at  http://localhost:${typeof at === 'object' && at ? at.port : PORT}\n`)
  // Stated on every boot, both ways round: "no password" is the historical
  // default and safe on a LAN, but it is exactly the thing you want to notice
  // before pointing a public hostname at this.
  if (PASSWORD) console.log('  Auth: password required (KOTHAI_PASSWORD is set)\n')
  else
    console.log(
      '  Auth: none — anyone who can reach this port has full access. Set KOTHAI_PASSWORD to require a password.\n',
    )
  if (telegramActive) console.log('  Telegram capture: on\n')
  if (reembedding) console.log('  Re-embedding the library in the background after an embedding change…\n')
})

process.on('SIGINT', async () => {
  console.log('\nShutting down…')
  await ai.shutdown()
  process.exit(0)
})
