// POST /api/v1/wipe — the Settings "danger zone" reset. Erases the user's
// CONTENT (notes, spaces, chats, the learned tag vocabulary, and the uploaded
// images those notes referenced) and deliberately leaves model settings
// untouched: the app comes back configured rather than dumped into first-run
// setup.
//
// This is the only irreversible destructive route in the app, so the
// confirmation is enforced HERE and not just in the UI — a mis-fired fetch(),
// a stale tab, or a page-embedded script must not be able to erase anything
// without the exact token. The client's type-to-confirm box produces it.
import type { WipeResult } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import { clearLibrary } from '../core/db/library.ts'
import { ownerId } from '../core/db/open.ts'
import { clearUploads } from '../core/uploads.ts'
import { json, readBodyAs } from '../lib/http.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

export const CONFIRM_TOKEN = 'DELETE'

// The body is a single short field; no reason to buffer more than that.
const BODY_LIMIT = 4 * 1024

export async function handleWipe(req: IncomingMessage, res: ServerResponse) {
  const { confirm } = await readBodyAs(req, bodies.wipe, BODY_LIMIT)
  // Exact match, no trimming or case-folding: "delete" or " DELETE " means
  // the user did not type the confirmation the UI asked for.
  if (confirm !== CONFIRM_TOKEN) {
    return json(res, 400, { error: `Type ${CONFIRM_TOKEN} to confirm.`, code: 'confirm_required' })
  }
  // All of it or none of it. Work in progress is for items that no longer
  // exist, so whatever it brings back is thrown away (finish in core/db/jobs.ts).
  const { items, spaces, chats, tags } = clearLibrary(ownerId())
  // Last, and non-fatal by construction (see clearUploads): the database is
  // already consistent by this point, so a stubborn file can't undo the wipe.
  await clearUploads()

  const body: WipeResult = { cleared: { items, spaces, chats, tags } }
  json(res, 200, body)
}
