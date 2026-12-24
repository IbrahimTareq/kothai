// Which vectors are comparable. Two models place the same words differently,
// and so does one model asked in two ways, so every vector is kept under a name
// for both. A changed name is what makes the library be indexed again.
import { createHash } from 'node:crypto'
import * as ai from '../ai/index.ts'
import { getAiConfig } from '../config.ts'
import { indexingLibrary } from '../core/db/job-progress.ts'
import * as settings from '../core/db/settings.ts'

// Raise when anything about how text becomes a vector changes: the task
// prefixes (ai/embed-input.ts's embedInput) or what goes into a passage.
// 4: a body passage carries its item's title into its vector.
const RECIPE = 4

// Null with no embedding model. The address is hashed, since some carry a key
// in their path and this is stored, and so reaches every backup. It counts
// because the same model name at another address can be another model.
export function embedKey(userId: string): string | null {
  if (!ai.roleEnabled('embed')) return null
  const { roles, envModels } = getAiConfig()
  const model = envModels.embed || settings.get(userId).embed
  const at = createHash('sha256')
    .update(roles.embed.baseUrl ?? '')
    .digest('hex')
  return `${RECIPE}:${model}:${at.slice(0, 8)}`
}

// The key to search by meaning with. Null while the library is still being
// indexed for it: a few items with vectors would push out better ones without.
// Ask finds by words alone then, and /api/v1/status says so.
export function searchKey(userId: string): string | null {
  const key = embedKey(userId)
  return key && !indexingLibrary(userId) ? key : null
}
