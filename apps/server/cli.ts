// Commands for the person running Kothai, beside the server:
//
//   node apps/server/cli.ts reset-password
//   docker exec kothai node apps/server/cli.ts reset-password
//   node apps/server/cli.ts reset-password anna@example.com
//
// Prints a one-time link to set a new password, good for an hour: the owner's, or
// that of someone they invited, who has no other way back in. Safe while
// the server runs: SQLite lets two connections share the file.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { DATA_DIR, PORT } from './config.ts'

const [command, email] = process.argv.slice(2)
if (command !== 'reset-password') {
  console.error('Usage: node apps/server/cli.ts reset-password [email]')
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
const { isClaimed, userByEmail } = await import('./core/db/accounts.ts')
openLibrary(file)
if (!isClaimed(ownerId())) {
  console.error('There is no account yet, so no password to reset. Kothai’s log says how to create one.')
  process.exit(1)
}
const { normalEmail } = await import('./accounts/credentials.ts')
const userId = email ? userByEmail(normalEmail(email))?.id : ownerId()
if (!userId) {
  console.error(`Nobody signs in with ${email}.`)
  process.exit(1)
}
console.log(`\n  Open this within the hour to set a password:\n\n  ${resetLink(userId, `http://localhost:${PORT}`)}\n`)
console.log('  If you reach Kothai at another address, use that in place of the part before /reset.\n')
