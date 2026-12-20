// A library as Kothai 1.4 wrote it (data/kothai.db), read and checked before
// anything is moved: every field in it is one this version knows. An unknown
// one stops the move, because dropping it silently is the one outcome nobody
// could ever notice.
import type { DatabaseSync } from 'node:sqlite'

// Says why a move stopped, in words for the person whose library it is.
export class MoveError extends Error {}

export interface OldNote {
  id: string
  type?: string
  url?: string | null
  content?: string
  title?: string
  summary?: string
  category?: string
  account?: string | null
  createdAt: string
  importedAt?: string
  tags?: string[]
  mindNote?: string
  siteTitle?: string | null
  siteDesc?: string | null
  siteName?: string | null
  article?: string | null
  thumb?: string | null
  thumbRatio?: number | null
  thumbSrc?: string | null
  thumbDescription?: string | null
  description?: string | null // what was seen in a pasted image, up to 1.4.0
  slides?: string[]
  slidesFetched?: boolean
  metaFetched?: boolean
  metaTries?: number
  image?: string | null
  ai?: { classify?: boolean; captions?: boolean; igReclassified?: boolean; tagsEdited?: boolean }
  score?: number // only on a note quoted in a chat
}

export interface OldSpace {
  id: string
  createdAt: string
  name: string
  description?: string
  parentId?: string
  tags: string[]
  itemIds: string[]
  removedIds: string[]
  canvas?: unknown
}

export interface OldMessage {
  ts?: string
  role: 'user' | 'ai'
  text?: string
  image?: string | null
  sources?: OldNote[]
}

export interface OldChat {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  messages: OldMessage[]
}

export interface OldSettings {
  models: Record<'llm' | 'embed' | 'vision', string>
  configured: boolean
  backups: boolean
  onDevice: boolean // its search vectors came from the on-device model, since removed
}

export interface OldLibrary {
  notes: OldNote[] // oldest first
  spaces: OldSpace[] // oldest first
  chats: OldChat[] // least recently used first
  settings: OldSettings | null
}

const MOVED = `id type url content title summary category account createdAt importedAt tags mindNote siteTitle siteDesc
  siteName article thumb thumbRatio thumbSrc thumbDescription slides slidesFetched metaFetched metaTries image
  description ai`
// Not carried over, on purpose: unused, or worked out from the rest. Search
// vectors are rebuilt when a search provider is connected.
const DROPPED = `unavailable unavailableAt availabilityCheckedAt dueDate pending metaNextTry seed _rev embedding`

const words = (s: string) => new Set(s.split(/\s+/))
const NOTE = words(`${MOVED} ${DROPPED}`)
const AI = words('classify captions igReclassified tagsEdited embed vision thumbVision embedRecipe')
const SPACE = words('id createdAt name description parentId tags itemIds removedIds canvas')
const CHAT = words('id title createdAt updatedAt messages')
const MESSAGE = words('ts role text image sources')
const SOURCE = new Set([...NOTE, 'score'])

// 1.4 cut long text by length, sometimes through the middle of an emoji, and
// half of one is not text: this database stores it as the replacement
// character. Done on reading, so what is written can be compared with it. One
// such caption would otherwise stop the whole library from moving.
const wellFormed = (_key: string, v: unknown): unknown => (typeof v === 'string' ? Buffer.from(v).toString() : v)

function known(row: object, fields: Set<string>, what: string, prefix = ''): void {
  const odd = Object.keys(row).filter(k => !fields.has(k))
  if (odd.length)
    throw new MoveError(
      `Your library has something this version doesn't know how to move: "${prefix}${odd[0]}" on a ${what}. Nothing was changed, and the previous version of Kothai still works. Please report this at https://github.com/IbrahimTareq/kothai/issues.`,
    )
}

function checkNote(n: OldNote, fields: Set<string>, what: string): void {
  known(n, fields, what)
  if (n.ai) known(n.ai, AI, what, 'ai.')
  for (const p of [n.thumb, n.image, ...(n.slides ?? [])])
    if (p && !p.startsWith('/uploads/'))
      throw new MoveError(`A picture in your library is not where pictures are kept: ${p}. Nothing was changed.`)
}

// A library made here nests its spaces properly (the route refuses anything
// else), but a backup is only a file: two spaces each inside the other would
// send the walk up the tree, here and in the browser, round forever.
export function checkNesting(spaces: { id: string; parentId?: string }[]): void {
  const parents = new Map(spaces.map(s => [s.id, s.parentId]))
  for (const { id } of spaces) {
    const seen = new Set<string>()
    for (let at = parents.get(id); at; at = parents.get(at)) {
      if (!parents.has(at) || seen.has(at))
        throw new MoveError("The library's spaces are nested in a loop, or inside a space it does not hold.")
      seen.add(at)
    }
  }
}

export function readOldLibrary(old: DatabaseSync): OldLibrary {
  const tables = new Set(
    old
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map(r => r.name),
  )
  if (!['notes', 'collections', 'chats', 'settings'].every(t => tables.has(t)))
    throw new MoveError(
      'This is not a Kothai 1.4 library. One from an older version has to be opened with Kothai 1.4 once, which updates it.',
    )
  const read = <T>(table: string): T[] =>
    old
      .prepare(`SELECT data FROM ${table} ORDER BY seq`)
      .all()
      .map(r => JSON.parse(String(r.data), wellFormed))
  const library: OldLibrary = {
    notes: read('notes'),
    spaces: read('collections'),
    chats: read('chats'),
    settings: readSettings(old),
  }
  for (const n of library.notes) checkNote(n, NOTE, 'note')
  for (const s of library.spaces) known(s, SPACE, 'space')
  for (const c of library.chats) {
    known(c, CHAT, 'chat')
    for (const m of c.messages) {
      known(m, MESSAGE, 'chat message')
      for (const s of m.sources ?? []) checkNote(s, SOURCE, 'note quoted in a chat')
    }
  }
  checkNesting(library.spaces)
  return library
}

// `residency_x = 'off'` is how the removed on-device provider recorded a role
// the person had switched off. Reading past it would start model calls after
// the upgrade that the install never made before.
//
// Model names without the configured flag mean the install was set up before
// first run existed, and must not be sent through it.
function readSettings(old: DatabaseSync): OldSettings | null {
  const r = old.prepare('SELECT * FROM settings WHERE id = 1').get()
  if (!r) return null
  const model = (role: string) => (r[`residency_${role}`] === 'off' ? '' : String(r[`remote_${role}`] ?? ''))
  const models = { llm: model('llm'), embed: model('embed'), vision: model('vision') }
  return {
    models,
    configured: r.configured === 1 || Boolean(r.remote_llm || r.remote_embed || r.remote_vision),
    backups: r.backups !== 0,
    onDevice: r.embed_provider === 'local',
  }
}
