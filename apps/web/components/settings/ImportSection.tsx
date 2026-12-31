// Settings' Import page: one row per platform Kothai can import
// from. Sources are separate rows rather than a single "drop your export"
// box because the platforms genuinely differ — Instagram exports JSON files,
// TikTok one big user_data_tiktok.json, Pocket, Raindrop and mymind a CSV, Omnivore a
// ZIP of JSON and markdown — so each
// needs its own accepted file types, its own "here's where the export button
// lives" instructions, and its own parser on the server. A shared target
// would have to accept the union of all of them and then guess.
//
// Each row owns its own import state, so a failed Instagram import doesn't
// blank out a result sitting under another source. Its steps stay folded until
// asked for: six paragraphs at once were most of what made Settings a wall of
// text. A file dropped on a folded row still imports. Adding a platform is an
// entry in IMPORT_SOURCES (packages/api/src/import-file.ts), a block of
// instructions below, and a parser in apps/server/import/.
import { useState, useRef } from 'react'
import type { ChangeEvent, DragEvent, ReactNode } from 'react'
import { SettingsFold, RowStatus } from './SettingsRow'
import { Icon } from '../icons'
import type { ImportResult } from '@kothai/api'
import { API, apiError } from '../../data/api'
import { IMPORT_SOURCES, validateImportFiles, type ImportSource } from '@kothai/api/import-file'
import { Button } from '../../ui/Button'

// Keyed by source id. Kept here rather than in the pure descriptor module so
// that stays free of JSX and unit-testable without a DOM.
const INSTRUCTIONS: Record<string, ReactNode> = {
  instagram: (
    <>
      Accounts Center → Your information and permissions → Export your information → format <b>JSON</b>. Drop{' '}
      <code>saved_posts.json</code> and <code>saved_collections.json</code> together, or the whole ZIP. Your collections
      become spaces. Posts and collections can also be imported separately, in either order.
    </>
  ),
  tiktok: (
    <>
      Profile → Settings and privacy → Account → Download your data, with file format <b>JSON</b>. Drop{' '}
      <code>user_data_tiktok.json</code> or the ZIP. Only your <b>favourites</b> come across: the videos you bookmarked,
      not likes or watch history. TikTok’s export names your collections but doesn’t say which videos are in them, so
      favourites arrive as one list.
    </>
  ),
  pocket: (
    <>
      Pocket shut down in 2025. If you downloaded your export, drop the ZIP or <code>part_000000.csv</code> (and any
      further <code>part_*.csv</code>). Archived items come across like unread ones, and your tags are kept.
    </>
  ),
  raindrop: <>Settings → Backups → Export as CSV, then drop the file. Your folders become spaces, and tags are kept.</>,
  omnivore: (
    <>
      Drop the export ZIP. If it is a large one, unzip it and choose all the <code>metadata_*.json</code> files, plus
      the <code>highlights/*.md</code> files if you want your highlights. Up to 1000 files at a time. Labels become
      tags.
    </>
  ),
  mymind: (
    <>
      Account → Export my mind, then drop <code>cards.csv</code>. Only cards with a link come across for now. Notes and
      images without one are skipped, and you’ll be told how many.
    </>
  ),
}

// What comes across, on the folded row.
const FROM: Record<string, string> = {
  instagram: 'Saved posts and collections',
  tiktok: 'Favourite videos',
  pocket: 'Links and tags',
  raindrop: 'Bookmarks, folders and tags',
  omnivore: 'Articles, labels and highlights',
  mymind: 'Cards with a link',
}

// The ones with no mark in components/brands.json, by what comes across instead.
const GLYPHS: Record<string, string> = { raindrop: 'bookmark', omnivore: 'article', mymind: 'link' }

export function ImportSection() {
  return (
    <div className="settings-rows">
      {IMPORT_SOURCES.map(source => (
        <ImportSourceRow key={source.id} source={source} />
      ))}
    </div>
  )
}

function ImportSourceRow({ source }: { source: ImportSource }) {
  const [open, setOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  // dragenter/dragleave fire for every child element the pointer crosses, so
  // a plain boolean flickers off as soon as the cursor moves over the row's
  // text. Counting enters against leaves is what keeps the state stable.
  const dragDepth = useRef(0)

  // Only clear a prior error/result once we have a new one to show, so a
  // failed import doesn't quietly vanish and the file input can be re-picked
  // without losing what happened last time.
  const importPost = async (files: File[]) => {
    setImporting(true)
    setError(null)
    try {
      const payload = await Promise.all(
        files.map(async file => ({
          name: file.name,
          data: await readAsDataUrl(file),
        })),
      )
      setResult(await API.importFiles({ source: source.id, files: payload }))
    } catch (e) {
      setError(
        apiError(e, 'Import failed. Check the server and try again.', {
          import_rolled_back: 'Nothing was saved: the disk write failed. Try again.',
        }),
      )
      setResult(null)
    }
    setImporting(false)
  }

  // One gate for both entry points (picker and drop) — see import-file.ts in packages/api.
  // A dropped file has been through no `accept` filter at all, so the checks
  // have to run in code, not just on the input.
  const acceptFiles = (files: File[]) => {
    setOpen(true) // a drop on a folded row reports inside it
    const reason = validateImportFiles(files, source)
    if (reason) {
      setError(reason)
      setResult(null)
      return
    }
    importPost(files)
  }

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files || [])]
    e.target.value = '' // allow re-picking the same file
    if (files.length) acceptFiles(files)
  }

  // Drag-and-drop onto the same target as the picker. preventDefault on
  // dragover is what actually makes an element a drop target; without it the
  // browser navigates away to the dropped file, losing the whole page.
  const endDrag = () => {
    dragDepth.current = 0
    setDragging(false)
  }
  const onDragEnter = (e: DragEvent) => {
    if (importing) return
    e.preventDefault()
    dragDepth.current++
    setDragging(true)
  }
  const onDragOver = (e: DragEvent) => {
    if (importing) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy' // show a copy cursor, not the default "move"
  }
  const onDragLeave = () => {
    if (--dragDepth.current <= 0) endDrag()
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    endDrag()
    if (importing) return
    // Every dropped file goes in one request — an export's posts and
    // collections files belong together, and taking only the first is how
    // collections used to get silently dropped.
    const files = [...(e.dataTransfer.files || [])]
    if (files.length) acceptFiles(files)
  }

  return (
    <SettingsFold
      title={source.label}
      icon={<Icon name={GLYPHS[source.id] ?? source.id} size={18} />}
      desc={importing ? 'Importing…' : dragging ? 'Drop to import' : FROM[source.id]}
      open={open}
      onToggle={e => setOpen(e.currentTarget.open)}
      data-drag={dragging || undefined}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="settings-row-extra import-steps">
        <p className="settings-row-desc">{INSTRUCTIONS[source.id]}</p>
        <Button asChild className="import-pick" aria-disabled={importing}>
          <label>
            <input type="file" multiple accept={source.accept} disabled={importing} onChange={onFileChange} />
            <span aria-live="polite">{importing ? 'Importing…' : 'Choose files'}</span>
          </label>
        </Button>
        <span className="import-hint">or drop them here</span>
      </div>
      {result && (
        <RowStatus>
          <div>{summarizeImport(result)}</div>
          {result.warnings.length > 0 && (
            <ul className="import-warnings">
              {result.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </RowStatus>
      )}
      {error && <RowStatus tone="error">{error}</RowStatus>}
    </SettingsFold>
  )
}

// Reading a huge file this way holds 2-3 live copies (raw file + base64
// string + the JSON.stringify copy) in memory, which is why
// validateImportFiles runs on size BEFORE anything gets here.
function readAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Could not read that file.'))
    }
    reader.onerror = () => reject(reader.error || new Error('Could not read that file.'))
    reader.readAsDataURL(file)
  })
}

// One honest sentence from all four counters — never a copy branch whose
// truth depends on the server also having sent a warning. imported === 0 is
// only "nothing new" when skipped/failed are also 0 (a genuinely empty
// export); otherwise it must still say what happened (skips, failures).
// A collections-only import legitimately imports nothing while still
// updating spaces, so that case gets its own sentence rather than claiming
// the export was empty. "Item", not "post": the same sentence reports a
// bookmark import, where "Imported 2 posts" read wrong.
function summarizeImport(r: ImportResult) {
  if (r.imported === 0 && r.skipped === 0 && r.failed === 0) {
    return r.spaces > 0
      ? `No new items, ${r.spaces} space${r.spaces === 1 ? '' : 's'} updated.`
      : 'That export had nothing to import.'
  }
  const parts: string[] = [`Imported ${r.imported} item${r.imported === 1 ? '' : 's'}`]
  if (r.skipped > 0) parts.push(`skipped ${r.skipped} already saved`)
  if (r.spaces > 0) parts.push(`${r.spaces} space${r.spaces === 1 ? '' : 's'} updated`)
  let s = parts.join(', ')
  if (r.failed > 0) s += `, ${r.failed} failed`
  return `${s}.`
}
