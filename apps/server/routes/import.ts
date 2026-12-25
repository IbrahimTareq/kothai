// POST /api/v1/imports — ties together the ZIP reader, the importer registry, and
// the phase-one save + background-enrich pattern used by a save. This is
// the ONLY consumer of apps/server/import/* today.
import type { ImportResult } from '@kothai/api'
import { bodies } from '@kothai/api/requests'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { addItem } from '../core/db/items.ts'
import { findByCanonicalUrl, trashedAtLink } from '../core/db/links.ts'
import { PRIORITY, queue } from '../core/db/jobs.ts'
import { transaction } from '../core/db/open.ts'
import { fileIntoSpaces } from '../import/spaces.ts'
import { IMPORTERS, findImporter } from '../import/index.ts'
import type { Importer, ParsedExport } from '../import/index.ts'
import { readZip, MAX_TOTAL_BYTES } from '../lib/zip.ts'
import { fail, json, readBodyAs } from '../lib/http.ts'
import { canonicalUrl } from '../links/canonical.ts'
import { writeWords } from '../understand/words.ts'

// Uploads arrive as JSON { name, data } with data base64 (raw or data-URL),
// matching the app's existing pasted-image transport. This bounds the RAW
// HTTP body (the JSON text, which is mostly the base64 string) — base64
// inflates the underlying file by ~4/3, so this comfortably covers a Meta
// export in the tens of megabytes without the request itself ballooning
// past what readBody buffers in memory before handing it to JSON.parse.
const BODY_LIMIT = 64 * 1024 * 1024

// A real export is a handful of files (or one ZIP) — except Omnivore's, which
// writes one file per 20 items, so a few-thousand-item library is a couple of
// hundred loose files. This only exists to stop a request from carrying
// thousands of tiny uploads, each of which costs a base64 decode and a ZIP
// scan before the body limit above would notice.
const MAX_UPLOADS = 1000

export async function handleImport(userId: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBodyAs(req, bodies.import, BODY_LIMIT)
  const bad = (error: string) => fail(res, 400, 'bad_import', error)

  // One import can carry several uploads: an Instagram export hands you
  // saved_posts.json and saved_collections.json as separate files, and
  // making the user import them one at a time is exactly the flow that used
  // to lose their collections. `{ name, data }` stays valid as the one-file
  // shorthand the client used before this.
  const uploads = body.files ?? [{ name: body.name, data: body.data }]
  if (!uploads.length) return bad('Provide at least one file.')
  if (uploads.length > MAX_UPLOADS) {
    return bad(`Too many files at once — import up to ${MAX_UPLOADS} at a time.`)
  }

  const files = new Map<string, Buffer>()
  // Decompression budget shared across every archive in this request. Left
  // per-call (readZip's own default), N archives would each get the full
  // MAX_TOTAL_BYTES, so splitting one zip bomb into ten uploads would buy
  // ten times the budget — see apps/server/lib/zip.ts.
  let zipBudget = MAX_TOTAL_BYTES
  for (const [i, upload] of uploads.entries()) {
    const b64 = (upload.data ?? '').replace(/^data:[^;]*;base64,/, '')
    if (!b64) return bad('Provide each file as base64 `data`.')
    const buf = Buffer.from(b64, 'base64')

    // ZIP magic "PK" → unpack; anything else is treated as a single JSON file
    // (lets someone import a bare saved_posts.json without zipping it first).
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
      let entries: Map<string, Buffer>
      try {
        entries = readZip(buf, { maxTotalBytes: zipBudget })
      } catch (e) {
        return bad(`Could not read that ZIP: ${e instanceof Error ? e.message : e}`)
      }
      for (const [entryName, entryBuf] of entries) {
        zipBudget -= entryBuf.length
        // Prefixed with the upload's index so two uploads carrying the same
        // path (two partial exports, both with saved_posts.json) can't
        // overwrite each other in this Map. Importers match filenames with
        // `(^|\/)name$`, so a path prefix reads exactly like the directory
        // prefix real export ZIPs already carry.
        files.set(`${i}/${entryName}`, entryBuf)
      }
    } else {
      files.set(`${i}/${upload.name || 'upload.json'}`, buf)
    }
  }

  // The Import section the user dropped onto names its own platform, so the
  // route can check the upload against THAT importer and say what was
  // expected. Sniffing across all importers stays as the fallback for the
  // untagged single-file API.
  let importer: Importer | null
  if (body.source != null) {
    importer = IMPORTERS.find(i => i.name === body.source) ?? null
    if (!importer) {
      return bad(`Unknown import source. Expected one of: ${IMPORTERS.map(i => i.name).join(', ')}.`)
    }
    let matches = false
    try {
      matches = importer.sniff(files)
    } catch {
      matches = false
    }
    if (!matches) {
      return json(res, 400, {
        error: `That doesn't look like ${importer.label || importer.name} data — expected ${importer.expects || 'the export files'}.`,
        code: 'import_source_mismatch',
      })
    }
  } else {
    importer = findImporter(files)
    if (!importer) {
      return bad(`Not a recognized export. Expected one of: ${IMPORTERS.map(i => i.name).join(', ')}.`)
    }
  }

  let parsed: ParsedExport
  try {
    parsed = importer.parse(files)
  } catch (e) {
    // parse() is documented to degrade rather than throw, but the route is
    // the trust boundary for this upload — an unexpected throw here must
    // still land as a clean 400, not the router's generic 500.
    return bad(`Could not parse that export: ${e instanceof Error ? e.message : e}`)
  }
  // A future importer that omits/mis-shapes any of these must not turn into
  // an unhandled throw further down (the .push()/.length/for-of calls below).
  const items = Array.isArray(parsed.items) ? parsed.items : []
  // [{ name, urls }] — a collection's own member URLs, resolved to note ids
  // further down rather than joined onto `items` by the parser. See the
  // filing block below for why that ordering matters.
  const parsedCollections = Array.isArray(parsed.collections) ? parsed.collections : []
  const warnings = Array.isArray(parsed.warnings) ? parsed.warnings.slice() : []

  // Everything or nothing: the items, the spaces they go in and the work they
  // need are one change. Nothing here waits on anything, so nothing else can
  // run in between either: a second import sees all of this one, and a server
  // killed midway has imported nothing rather than some of it.
  const u = userId
  let saved: { imported: number; skipped: number; touched: number; unresolved: number }
  try {
    saved = transaction(() => saveAll(u, importer, items, parsedCollections))
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    console.error('[import] nothing saved:', why)
    return json(res, 500, {
      error: `Could not save imported notes (${why}). Nothing was imported — try again.`,
      code: 'import_rolled_back',
    })
  }

  // "item", not "post": a bookmark import's entries are links, not posts.
  //
  // The specific dead end this import used to hit silently: drop only
  // saved_collections.json and you'd get Spaces containing nothing, with no
  // hint that the posts file was the missing half. The file hint is
  // Instagram's alone — Raindrop reaches this too (an item that failed to
  // save), and has no saved_posts.json to point at.
  if (saved.unresolved > 0) {
    const hint = importer.name === 'instagram' ? ' — import saved_posts.json too' : ''
    warnings.push(`${saved.unresolved} item(s) in these collections aren't saved yet${hint}.`)
  }

  // `warnings` (parser + the one pushed above) always rides along — a
  // partial/degraded parse must never look like a clean, complete import.
  const result: ImportResult = {
    importer: importer.name,
    imported: saved.imported,
    skipped: saved.skipped,
    failed: 0, // an import that cannot save an item saves none
    spaces: saved.touched,
    warnings,
  }
  json(res, 200, result)
}

function saveAll(
  u: string,
  importer: Importer,
  items: ParsedExport['items'],
  collections: ParsedExport['collections'],
) {
  // Every link this import mentions, by what it really points at: what was
  // already saved as well as what is added now. A collection's members are
  // found through it, so one that was skipped as a duplicate is filed all the
  // same (see fileIntoSpaces). One in the trash counts as saved and stays there,
  // or importing the same export again would undo a clear-out.
  const byUrl = new Map<string, string>()
  const look = (url: string): string | null => {
    const key = canonicalUrl(url)
    const id = byUrl.get(key) ?? findByCanonicalUrl(u, url) ?? trashedAtLink(u, url)
    if (id) byUrl.set(key, id)
    return id
  }
  let imported = 0
  for (const item of items) {
    const key = canonicalUrl(item.url)
    if (!key || look(item.url)) continue
    // Deliberately no arrival stamp: the board sorts on the date the item was
    // first saved, and breaks ties by the order things were added.
    const { id } = addItem(u, importer.deriveItem(item))
    byUrl.set(key, id)
    queue(u, id, 'fetch', { priority: PRIORITY.bulk, reason: 'import' })
    writeWords(u, id)
    imported++
  }
  for (const c of collections) for (const url of Array.isArray(c?.urls) ? c.urls : []) look(url)
  return { imported, skipped: items.length - imported, ...fileIntoSpaces(u, collections, byUrl, importer.label) }
}
