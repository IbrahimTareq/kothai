// The people in a library and the invitations to it, for its owner. Accepting one
// is a way in, and is in account.ts with the others.
import type { Members } from '@kothai/api'
import type { ServerResponse } from 'node:http'
import { createInvite } from '../accounts/invites.ts'
import * as store from '../core/db/members.ts'
import { removeUnused } from '../core/uploads.ts'
import { fail, json } from '../lib/http.ts'

export function handleMembers(library: string, res: ServerResponse): void {
  const body: Members = {
    members: store.members(library),
    invites: store.invites(library, new Date().toISOString()),
  }
  json(res, 200, body)
}

export async function handleRemoveMember(library: string, res: ServerResponse, id: string): Promise<void> {
  const pictures = store.removeMember(library, id)
  if (!pictures) return fail(res, 404, 'not_found', 'There is no such person here.')
  await removeUnused(pictures)
  json(res, 200, { ok: true })
}

export function handleInvite(library: string, res: ServerResponse): void {
  json(res, 200, createInvite(library))
}

export function handleCancelInvite(library: string, res: ServerResponse, id: string): void {
  if (store.cancelInvite(library, id)) json(res, 200, { ok: true })
  else fail(res, 404, 'not_found', 'There is no such invitation.')
}
