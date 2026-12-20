// GET /changes: what moved since a client last asked, for an open board and for
// an offline copy alike.
import type { Changes } from '@kothai/api'
import type { ServerResponse } from 'node:http'
import { countPending } from '../core/db/board.ts'
import { canAnswerFrom, deletedSince, itemsChangedSince } from '../core/db/changes.ts'
import { currentRev, libraryId } from '../core/db/open.ts'
import { spacesRev } from '../core/db/spaces.ts'
import { fail, json } from '../lib/http.ts'
import { decodeCursor, encodeCursor } from './cursor.ts'
import { toItem } from './wire.ts'

interface Since {
  library: string
  rev: number
  spacesRev: number
}
const isSince = (c: Partial<Since> | null): c is Since =>
  typeof c?.library === 'string' && Number.isInteger(c.rev) && Number.isInteger(c.spacesRev)

// Where the library is now.
export const changesCursor = (u: string): string =>
  encodeCursor({ library: libraryId(), rev: currentRev(), spacesRev: spacesRev(u) } satisfies Since)

// A cursor from another library (a restore or a wipe replaced it) or from before
// the oldest deletion still remembered answers resync, since the client cannot
// trust a partial answer. One from before a restart is still good. No `since`
// is also a resync: that is how a client gets its first cursor.
export function handleChanges(userId: string, res: ServerResponse, url: URL) {
  const raw = url.searchParams.get('since')
  const u = userId
  const cursor = changesCursor(u)
  const since = raw === null ? null : decodeCursor<Partial<Since>>(raw)
  if (raw !== null && !isSince(since)) return fail(res, 400, 'bad_cursor', 'bad cursor')
  const body: Changes =
    !isSince(since) || since.library !== libraryId() || !canAnswerFrom(since.rev)
      ? { resync: true, cursor }
      : {
          cursor,
          items: itemsChangedSince(u, since.rev).map(toItem),
          deleted: deletedSince(u, since.rev),
          pending: countPending(u),
          spacesChanged: since.spacesRev !== spacesRev(u),
        }
  json(res, 200, body)
}
