// Commands for the person running Kothai, beside the server:
//
//   node apps/server/cli.ts reset-password
//   docker exec kothai node apps/server/cli.ts reset-password
//
// Prints a one-time link to set a new password, good for an hour. Safe while
// the server runs: SQLite lets two connections share the file.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR, PORT } from './config.ts'

const [command] = process.argv.slice(2)
if (command !== 'reset-password') {
  console.error('Usage: node apps/server/cli.ts reset-password')
  process.exit(2)
}
const file = path.join(DATA_DIR, 'library.db')
// Opening it would create an empty library, and a link into nothing.
if (!existsSync(file)) {
  console.error(`No library at ${file}. Start Kothai once first, then run this again.`)
  process.exit(1)
}
const { openLibrary, ownerId } = await import('./core/db/open.ts')
const { resetLink } = await import('./accounts/index.ts')
const { isClaimed } = await import('./core/db/accounts.ts')
openLibrary(file)
if (!isClaimed(ownerId())) {
  console.error('There is no account yet, so no password to reset. The link that creates one is in Kothai’s log.')
  process.exit(1)
}
console.log(
  `\n  Open this within the hour to set a password:\n\n  ${resetLink(ownerId(), `http://localhost:${PORT}`)}\n`,
)
console.log('  If you reach Kothai at another address, use that in place of the part before /reset.\n')
