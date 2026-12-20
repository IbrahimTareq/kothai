// POST /api/wipe — the Settings "danger zone" reset. Erases the user's
// CONTENT (notes, spaces, chats, the learned tag vocabulary, and the uploaded
// images those notes referenced) and deliberately leaves model settings
// untouched: the app comes back configured rather than dumped into first-run
// setup.
//
// This is the only irreversible destructive route in the app, so the
// confirmation is enforced HERE and not just in the UI — a mis-fired fetch(),
// a stale tab, or a page-embedded script must not be able to erase anything
// without the exact token. The client's type-to-confirm box produces it.
import { clearLibrary } from '../core/db/library.ts'
import { ownerId } from '../core/db/open.ts'
import { clearUploads } from '../core/uploads.ts'
import { json, readBody } from '../lib/http.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

export const CONFIRM_TOKEN = 'DELETE'

// The body is a single short field; no reason to buffer more than that.
const BODY_LIMIT = 4 * 1024

// readBody hands back `unknown`, and this route is the one place that must not
// be talked into a match. Local rather than lifted into apps/server/lib/: that is
// the security floor, and a guard there needs a test that fails without it.
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

export async function handleWipe(req: IncomingMessage, res: ServerResponse) {
  let body: unknown
  try {
    body = await readBody(req, BODY_LIMIT)
  } catch {
    return json(res, 400, { error: 'Could not read the request.' })
  }
  // Exact match, no trimming or case-folding: "delete" or " DELETE " means
  // the user did not type the confirmation the UI asked for.
  if (!isRecord(body) || body.confirm !== CONFIRM_TOKEN) {
    return json(res, 400, { error: `Type ${CONFIRM_TOKEN} to confirm.`, code: 'confirm_required' })
  }
  // All of it or none of it. Work in progress is for items that no longer
  // exist, so whatever it brings back is thrown away (finish in core/db/jobs.ts).
  const { items, spaces, chats, tags } = clearLibrary(ownerId())
  // Last, and non-fatal by construction (see clearUploads): the database is
  // already consistent by this point, so a stubborn file can't undo the wipe.
  await clearUploads()

  json(res, 200, { cleared: { notes: items, collections: spaces, chats, tags } })
}
