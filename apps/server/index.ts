// Kothai backend entry — opens the library, then starts the AI provider, the
// background work and the HTTP server.
import { rmSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR, LEGACY_PASSWORD, PORT, RESET_PASSWORD, getAiConfig, setAiCredentials } from './config.ts'
import { readCredentials } from './data/credentials.ts'
import { MoveError } from './core/db/move.ts'
import { openOrMoveLibrary } from './core/open-library.ts'

// Before anything else: every module below reads the library. A library that
// cannot be moved stops the start with the reason and nothing else, not a stack
// trace that buries it.
try {
  await openOrMoveLibrary()
} catch (e) {
  if (!(e instanceof MoveError)) throw e
  console.error(`\n  ${e.message}\n`)
  process.exit(1)
}

const { createServer } = await import('./router.ts')
const { moveCaptureToken, resetLink, setupCode } = await import('./accounts/index.ts')
const { endExpired, isClaimed } = await import('./core/db/accounts.ts')
const ai = await import('./ai/index.ts')
const { modelsForEnv } = await import('./ai/connect.ts')
const { startUsageLog } = await import('./ai/usage.ts')
const { wipeExpired } = await import('./bringback/trash.ts')
const { purgeDeleted } = await import('./core/db/changes.ts')
const { ownerId } = await import('./core/db/open.ts')
const settings = await import('./core/db/settings.ts')
const { failStopped } = await import('./core/db/sorts.ts')
const { tidyStoredThumbs } = await import('./links/fetch.ts')
const { startWork } = await import('./understand/index.ts')
const { indexIfNeeded } = await import('./understand/requests.ts')
const { tidyTags } = await import('./understand/tidy-tags.ts')
const { writeMissingWords } = await import('./understand/words.ts')
const { sweepUploads } = await import('./lib/upload.ts')

const server = createServer()

// Housekeeping that can wait for another day. On a full disk it throws, and
// ending the server over it would leave nobody able to open Kothai and free
// some space.
//
// A synchronous `fn` has run by the time this returns, so only one that waits
// has to be waited for.
const tryTo = async (what: string, fn: () => unknown) => {
  try {
    await fn()
  } catch (e) {
    console.error(`[library] could not ${what}:`, e instanceof Error ? e.message : e)
  }
}
const purge = async () => {
  // Before the markers, so one wiped now is a marker with its 90 days ahead.
  await tryTo('clear out the trash', wipeExpired)
  await tryTo('clear out old deletions', purgeDeleted)
  await tryTo('clear out expired sign-ins', () => endExpired(new Date().toISOString()))
}

await purge()
tryTo('clear out unfinished uploads', sweepUploads)
// Before the first request, so a Shortcut holding the old capture token never
// meets a gate that does not know it yet.
tryTo('keep the capture token as a key', () => moveCaptureToken(ownerId(), DATA_DIR))
// The Telegram bot is gone; the iPhone app saves instead. Its token lived in
// this file, outside SQLite so backups and exports never carried it, which
// also means no migration removes it. A file that is not there is no error.
tryTo('remove the Telegram bot token', () => rmSync(path.join(DATA_DIR, 'telegram.json'), { force: true }))
// Before the provider starts: it reads each role's endpoint from config at
// init, so loading the credential later would boot every role with none.
setAiCredentials(readCredentials())
settings.replaceRetired(ownerId(), getAiConfig().roles)
settings.nameSpeech(ownerId(), getAiConfig().roles)
await ai.initProvider(settings.get(ownerId()))
// Before the first model call. Off until here, so tests and scripts never write
// usage rows.
tryTo('start the record of AI calls', startUsageLog)
tryTo('end a sort the last run stopped in', failStopped)
tryTo('give each tag one spelling', () => tidyTags(ownerId()))
// Before the first request: a library just moved is searchable at once.
tryTo('make the library searchable', () => writeMissingWords(ownerId()))
// The embedding model can have changed while the server was off, by an
// environment variable or an upgrade.
tryTo('index the library again', () => indexIfNeeded(ownerId()))
// After the provider: a job asks which roles are on, and that throws until
// initProvider has run. Picks up whatever the last run left unfinished.
startWork()
// Not waited for: the endpoint may be down, and Kothai starts without it.
modelsForEnv(settings.get(ownerId()))
  .then(async models => {
    if (!Object.values(models).some(Boolean)) return
    settings.save(ownerId(), { models })
    await ai.applySettings(models)
    indexIfNeeded(ownerId())
  })
  .catch(e => console.error('[ai] could not pick models:', e))
// In the background, one file at a time: a first run on a big library takes a while.
tidyStoredThumbs().catch(e => console.error('[thumb] stored-thumbnail sweep failed:', e))
// Automatic backups into data/backups (apps/server/backups.ts): checked hourly, the
// first time a minute after boot rather than while the server is still starting.
const { backupIfDue } = await import('./backups.ts')
setTimeout(backupIfDue, 60_000).unref()
setInterval(
  async () => {
    await purge()
    return backupIfDue()
  },
  60 * 60 * 1000,
).unref()
server.listen(PORT, () => {
  // The port it got, not the one asked for: PORT=0 lets the system pick a free one.
  const at = server.address()
  // Railway and Render say where they serve this. The log's link was to localhost
  // on Railway, which nobody could open.
  const domain = process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RENDER_EXTERNAL_HOSTNAME
  const base = domain ? `https://${domain}` : `http://localhost:${typeof at === 'object' && at ? at.port : PORT}`
  console.log(`\n  📒 Kothai running at  ${base}\n`)
  const claimed = isClaimed(ownerId())
  const elsewhere = domain ? '' : `  (use your own address for Kothai in place of ${base} if it differs)\n`
  if (!claimed) {
    const code = setupCode()
    console.log(
      code
        ? `  No account yet. To create one, open:\n  ${base}/#setup=${encodeURIComponent(code)}\n${elsewhere}  Setup code: ${code}\n`
        : '  No account yet. Open Kothai and enter an email and the password in KOTHAI_PASSWORD.\n',
    )
  } else if (RESET_PASSWORD) {
    // For hosts with no shell to run cli.ts in (Railway).
    console.log(`  To set a new password, open within the hour:\n  ${resetLink(ownerId(), base)}\n${elsewhere}`)
  }
  // Left set after an upgrade it does nothing, and someone reading the
  // environment would think it still guards the install.
  if (LEGACY_PASSWORD && claimed)
    console.log('  KOTHAI_PASSWORD is no longer used: sign in with your email. You can remove it.\n')
})

// Nothing to wait for: work cut off here is picked up at the next start.
// SIGTERM is what `docker stop` sends: process 1 ignores a signal it has no
// handler for, so every stop and restart took ten seconds and ended in a kill.
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, async () => {
    console.log('\nShutting down…')
    await ai.shutdown()
    process.exit(0)
  })
