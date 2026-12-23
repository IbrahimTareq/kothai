// GET /api/v1/export — a full backup of your data as one downloadable JSON file:
// items, spaces, chats, and model settings. The mirror image of import.ts,
// minus the format-detection/ZIP-reading machinery (there's only one shape
// to write here: our own).
//
// Search vectors and passages are made from the rest, so they're left out to
// keep the file small and human-readable: an article's passages are its text
// again.
import * as chats from '../core/db/chats.ts'
import { selectItems } from '../core/db/items.ts'
import * as settings from '../core/db/settings.ts'
import * as spaces from '../core/db/spaces.ts'
import { toChat, toDetail, toSpace } from './wire.ts'
import type { ServerResponse } from 'node:http'

export function handleExport(userId: string, res: ServerResponse) {
  const u = userId
  const bundle = {
    version: 2,
    exportedAt: new Date().toISOString(),
    items: selectItems(u, 'ORDER BY i.seq DESC').map(i => {
      const { passages, ...item } = toDetail(i)
      return item
    }),
    spaces: spaces.all(u).map(toSpace),
    chats: chats.all(u).map(toChat),
    settings: { current: settings.get(u) },
  }
  const stamp = bundle.exportedAt.slice(0, 10)
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    // Saved as a file instead of navigated to.
    'Content-Disposition': `attachment; filename="kothai-export-${stamp}.json"`,
  })
  res.end(JSON.stringify(bundle, null, 2))
}
