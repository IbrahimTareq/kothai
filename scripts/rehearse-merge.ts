// Merges the cards that share a link in a COPY of a library, checks nothing
// was lost, and prints what happened, before the real one is trusted to it.
//
//   cp -R data /somewhere/copy && node scripts/rehearse-merge.ts /somewhere/copy
import { existsSync } from 'node:fs'
import path from 'node:path'

const dir = process.argv[2] && path.resolve(process.argv[2])
if (!dir || !existsSync(path.join(dir, 'library.db'))) {
  console.error('Give the folder of a copied library: one holding library.db and uploads/.')
  process.exit(1)
}
// Before config.ts is first imported, which freezes its paths: every module
// below, removeUnused among them, then reads and writes the copy only.
const liveEnv = { ...process.env }
process.env.KOTHAI_DATA_DIR = dir
const { UPLOAD_DIR, resolveConfig } = await import('../apps/server/config.ts')
if (dir === resolveConfig(liveEnv).DATA_DIR) {
  console.error('That is the live library. Copy it first and give the copy.')
  process.exit(1)
}
const { fileFor, fileNames } = await import('../apps/server/core/db/files.ts')
const { duplicateGroups, rekeyLinks } = await import('../apps/server/core/db/duplicates.ts')
const { countItems, getItem } = await import('../apps/server/core/db/items.ts')
const { openLibrary, ownerId } = await import('../apps/server/core/db/open.ts')
const spaces = await import('../apps/server/core/db/spaces.ts')
const { mergeDuplicates } = await import('../apps/server/core/merge-duplicates.ts')
const { textLength } = await import('../apps/server/understand/fetch.ts')

openLibrary(path.join(dir, 'library.db'))
const cards = () => countItems(ownerId())

// Keyed again here as the merge keys them, so the groups read are its groups.
rekeyLinks()
const cardsBefore = cards()
const before = duplicateGroups().map(({ userId, ids }) => {
  const members = ids.map(id => getItem(userId, id)).filter(i => i !== null)
  const [keeper] = ids
  const all = spaces.all(userId)
  const typed = members.find(m => m.content?.source === 'typed')
  return {
    userId,
    keeper,
    tags: new Set(members.flatMap(m => m.tags)),
    notes: members.map(m => m.note.trim()).filter(Boolean),
    // Every copy's 1.4 note text, not only the one kept: the others are the
    // only copy of someone's words, and a merge once deleted them.
    typed: members.flatMap(m => (m.content?.source === 'typed' ? [m.content.text.trim()] : [])).filter(Boolean),
    // Every space the group was in, and whether the kept card was itself
    // taken out of it by hand, which stands.
    spaces: all
      .filter(s => members.some(m => s.itemIds.includes(m.id)))
      .map(s => ({ id: s.id, removed: s.removedIds.includes(keeper) })),
    text: typed ? typed.content?.text : Math.max(...members.map(textLength)),
  }
})

const report = await mergeDuplicates({ backUp: false })

function check(): string | null {
  for (const g of before) {
    const kept = getItem(g.userId, g.keeper)
    if (!kept) return `the oldest card ${g.keeper} is gone`
    for (const t of g.tags) if (!kept.tags.includes(t)) return `${g.keeper} lost the tag "${t}"`
    // A note already in the kept typed text is not added twice, so either counts.
    const holds = (words: string) => kept.note.includes(words) || (kept.content?.text ?? '').includes(words)
    for (const n of g.notes) if (!holds(n)) return `${g.keeper} lost a note`
    for (const t of g.typed) if (!holds(t)) return `${g.keeper} lost a copy's typed text`
    for (const s of g.spaces) {
      const now = spaces.get(g.userId, s.id)
      const held = now?.itemIds.includes(g.keeper) || (s.removed && now?.removedIds.includes(g.keeper))
      if (!held) return `${g.keeper} is not in space ${s.id}`
    }
    const text = typeof g.text === 'string' ? kept.content?.text : textLength(kept)
    if (text !== g.text) return `${g.keeper} did not keep the group's best text`
    const own = new Set(fileNames(g.userId, g.keeper))
    for (const [, id] of (kept.content?.text ?? '').matchAll(/\/api\/v1\/files\/([\w-]+)/g)) {
      const file = fileFor(g.userId, id)
      if (!file || !own.has(file.name)) return `${g.keeper} links to a picture ${id} that is not its own`
      if (!existsSync(path.join(UPLOAD_DIR, file.name))) return `${g.keeper}'s picture ${file.name} is not in uploads/`
    }
  }
  if (duplicateGroups().length) return 'cards that share a link remain'
  return null
}

const failed = check()
if (failed) {
  console.error(`Check failed: ${failed}`)
  process.exit(1)
}
console.log(JSON.stringify({ ...report, cardsBefore, cardsAfter: cards(), checks: 'passed' }, null, 2))
