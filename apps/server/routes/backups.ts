// /api/v1/backups — the backups apps/server/backups.ts keeps in data/backups, as
// Settings shows them: the list, a download of any one, and whether, when and
// how many are made automatically. The download is how a copy leaves a PaaS volume, which has no
// other way out.
import type { Backups } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DATA_DIR } from '../config.ts'
import * as settings from '../core/db/settings.ts'
import { listBackups } from '../backups.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'

async function overview(userId: string): Promise<Backups> {
  const { files, failure } = await listBackups()
  return { ...settings.backups(userId), files, failure }
}

export async function handleListBackups(userId: string, res: ServerResponse): Promise<void> {
  json(res, 200, await overview(userId))
}

export async function handleSetBackups(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { enabled, ...schedule } = await readBodyAs(req, bodies.backups, 1024)
  settings.save(userId, { backups: enabled, schedule })
  json(res, 200, await overview(userId))
}

// `name` comes from the URL, so it is served only if the listing itself
// produced it — never joined onto a path first and checked after.
export async function handleDownloadBackup(res: ServerResponse, name: string): Promise<void> {
  const file = (await listBackups()).files.find(f => f.name === name)
  if (!file) return fail(res, 404, 'not_found', 'No backup by that name.')
  res.writeHead(200, {
    'Content-Type': 'application/gzip',
    'Content-Length': file.size,
    'Content-Disposition': `attachment; filename="${file.name}"`,
    'Cache-Control': 'no-store',
  })
  await pipeline(createReadStream(path.join(DATA_DIR, 'backups', file.name)), res)
}
