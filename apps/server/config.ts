// Runtime configuration — the one place every path and the port are resolved
// from the environment. Defaults reproduce the pre-config behavior exactly, so
// an install that sets nothing behaves as it always has.
//
// Resolution order per value: specific env var → derived from KOTHAI_HOME → default.
// Vars are KOTHAI_-prefixed because PaaS and self-hosted environments inject a
// lot of generic names; PORT keeps its bare name since every platform sets it.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveAiConfig, type AiConfig, type AiCredentials } from './ai/endpoint-config.ts'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Written out rather than inferred, because 16 modules import the constants
// below: letting them infer from process.env (string | undefined) would push a
// wrong type into every one of those call sites at once.
interface Config {
  PORT: number
  DATA_DIR: string
  UPLOAD_DIR: string
  ALLOW_PRIVATE_FETCH: boolean
  SETUP_CODE: string | null
  LEGACY_PASSWORD: string | null
  RESET_PASSWORD: boolean
}

// The database now, and the one 1.4 left, which is moved at the first start.
const holdsLibrary = (dir: string): boolean =>
  ['library.db', 'kothai.db'].some(name => existsSync(path.join(dir, name)))

// Railway installs kept their library in data/data, because railway.toml set
// KOTHAI_HOME to the volume. Railway stopped reading that file on 2027-01-01,
// and without it Kothai opened a new, empty library beside the real one.
function defaultDataDir(root: string): string {
  const data = path.join(root, 'data')
  const nested = path.join(data, 'data')
  return !holdsLibrary(data) && holdsLibrary(nested) ? nested : data
}

// Takes its environment and root so tests can exercise precedence without
// touching process.env.
export function resolveConfig(env: NodeJS.ProcessEnv = process.env, root: string = ROOT): Config {
  const home = env.KOTHAI_HOME ? path.resolve(root, env.KOTHAI_HOME) : null

  const DATA_DIR = env.KOTHAI_DATA_DIR
    ? path.resolve(root, env.KOTHAI_DATA_DIR)
    : home
      ? path.join(home, 'data')
      : defaultDataDir(root)
  return {
    PORT: /^\d+$/.test(env.PORT ?? '') ? Number(env.PORT) : 5173,
    DATA_DIR,
    UPLOAD_DIR: path.join(DATA_DIR, 'uploads'),
    // Escape hatch for the outbound-fetch guard (apps/server/lib/ssrf.ts): lets link
    // previews reach private/loopback addresses again, for people stashing
    // intranet links on a trusted LAN. Opt-in only, and the allowed spellings
    // are deliberately narrow — a typo must fail closed, since anything that
    // silently disables an SSRF guard is worse than no guard at all.
    ALLOW_PRIVATE_FETCH: ['1', 'true'].includes((env.KOTHAI_ALLOW_PRIVATE_FETCH || '').toLowerCase()),
    // Creates the account on a new install. The installer makes one, so the link
    // it prints is ready to click; without it a code is made at each start and
    // printed in the log (accounts/index.ts).
    SETUP_CODE: env.KOTHAI_SETUP_CODE?.trim() || null,
    // Retired: before accounts, one shared password gated the whole app. It is
    // read only to claim an unclaimed account (apps/server/accounts/), in place of the
    // setup code, so an install that set it adds an email to the password it already
    // uses, without hunting for anything. Ignored once the account exists.
    LEGACY_PASSWORD: env.KOTHAI_PASSWORD || null,
    // Prints a one-time link to set a new password at every start, for hosts
    // with no shell to run `cli.ts reset-password` in (Railway).
    RESET_PASSWORD: ['1', 'true'].includes((env.KOTHAI_RESET_PASSWORD || '').toLowerCase()),
  }
}

const config = Object.freeze(resolveConfig())

export const PORT: number = config.PORT
export const DATA_DIR: string = config.DATA_DIR
export const UPLOAD_DIR: string = config.UPLOAD_DIR
export const ALLOW_PRIVATE_FETCH: boolean = config.ALLOW_PRIVATE_FETCH
export const SETUP_CODE: string | null = config.SETUP_CODE
export const LEGACY_PASSWORD: string | null = config.LEGACY_PASSWORD
export const RESET_PASSWORD: boolean = config.RESET_PASSWORD

// ---- inference endpoint ---------------------------------------------------
// Resolved on demand rather than frozen at import, because the app can now be
// given an endpoint at runtime (apps/server/data/credentials.ts) and must act on it
// without a container restart. Precedence and the env-wins-as-a-whole rule are
// documented where they are implemented, in apps/server/ai/endpoint-config.ts.
export type { RoleEndpoint } from './ai/endpoint-config.ts'

// The credential file, loaded once at boot and refreshed whenever it is
// written. Kept here rather than read from disk on every access so that
// getAiConfig() stays synchronous for the many sync callers.
let aiCredentials: AiCredentials | null = null

export function setAiCredentials(creds: AiCredentials | null): void {
  aiCredentials = creds
}

export function getAiConfig(): AiConfig {
  return resolveAiConfig(process.env, aiCredentials)
}
