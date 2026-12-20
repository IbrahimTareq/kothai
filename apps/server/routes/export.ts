// GET /api/v1/export — a full backup of your data as one downloadable JSON file:
// notes, spaces, chats, and model settings. The mirror image of import.ts,
// minus the format-detection/ZIP-reading machinery (there's only one shape
// to write here: our own).
//
// Search vectors are made from the rest, so they're left out to keep the file
// small and human-readable.
import * as chats from '../core/db/chats.ts'
import { selectItems } from '../core/db/items.ts'
import { ownerId } from '../core/db/open.ts'
import * as settings from '../core/db/settings.ts'
import * as spaces from '../core/db/spaces.ts'
import { toChat, toCollection, toNote } from '../note-shape.ts'
import { downloadJson } from '../lib/http.ts'
import type { ServerResponse } from 'node:http'

export function handleExport(res: ServerResponse) {
  const u = ownerId()
  const bundle = {
    version: 1,
    exportedAt: new Date().toISOString(),
    notes: selectItems(u, 'ORDER BY i.seq DESC').map(toNote),
    collections: spaces.all(u).map(toCollection),
    chats: chats.all(u).map(toChat),
    settings: { current: settings.get(u) },
  }
  const stamp = bundle.exportedAt.slice(0, 10)
  downloadJson(res, `kothai-export-${stamp}.json`, bundle)
}
