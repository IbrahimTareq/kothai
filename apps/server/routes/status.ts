// GET /api/v1/status: what the AI roles are doing, whether first run is over, how
// much is saved, and whether the last daily backup failed.
import { API_VERSION } from '@kothai/api'
import type { Info, Status } from '@kothai/api'
import { setupNeeded } from '../accounts/index.ts'
import type { Who } from '../accounts/index.ts'
import * as ai from '../ai/index.ts'
import { ROLES } from '../ai/roles.ts'
import { listBackups } from '../backups.ts'
import { userById } from '../core/db/accounts.ts'
import { countItems } from '../core/db/items.ts'
import { isConfigured, wasOnDevice } from '../core/db/settings.ts'
import { json } from '../lib/http.ts'
import { searchKey } from '../understand/embed-key.ts'
import type { ServerResponse } from 'node:http'

export async function handleStatus(
  { userId: u, accountId }: Pick<Who, 'userId' | 'accountId'>,
  res: ServerResponse,
): Promise<void> {
  const owner = accountId === u
  const body: Status = {
    account: { email: userById(accountId)?.email ?? '', owner },
    ...ai.statusSnapshot(),
    // False shows the first-run screen. An endpoint needs no consent, but no
    // role runs without a model name, and first run is what collects them:
    // skipping it dropped people into the app with every role dark.
    configured: isConfigured(u),
    count: countItems(u),
    ai: {
      // First run long done, no role able to run, and a library from when AI
      // ran on the device: the upgrade removed what it ran on. Without the
      // banner this drives, the install just went quiet, with nothing to say AI
      // had gone or where it went. For the owner, as below: nobody else can mend it.
      upgradeNeeded: owner && isConfigured(u) && wasOnDevice() && !ROLES.some(ai.roleEnabled),
      // As Ask decides it (routes/ask.ts).
      keywordOnly: !searchKey(u),
    },
    // Polled by every open window, so the banner shows without visiting
    // Settings, and goes once a backup succeeds.
    backupFailure: owner ? (await listBackups()).failure : null,
    // From the installer: in a container Kothai sees the container's address, not
    // the computer's, and a page open at localhost had none to give a phone.
    networkAddress: process.env.KOTHAI_NETWORK_ADDRESS?.trim() || null,
  }
  json(res, 200, body)
}

const MIN_CLIENT_VERSION = 1

// GET /api/v1/info. No build version here: this route answers strangers before
// the gate, and the install's exact version is fingerprinting they do not need.
export function handleInfo(res: ServerResponse): void {
  const info: Info = {
    apiVersion: API_VERSION,
    minClientVersion: MIN_CLIENT_VERSION,
    signIn: ['password'],
    // Lets the installer print the setup link only where it is wanted. A stranger
    // learns no more than the page they would be shown.
    setupNeeded: setupNeeded(),
    cloud: false,
  }
  json(res, 200, info)
}
