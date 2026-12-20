// A library as Kothai 1.4 left it: data/kothai.db with its own four tables and
// a JSON blob per row, plus the files in data/uploads. What the move and a
// restore of an old backup both read.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

type Row = Record<string, unknown>

export interface OldLibrary {
  notes?: Row[] // oldest first, as they were added
  collections?: Row[]
  chats?: Row[]
  settings?: Row | null
  usage?: number // how many rows of ai_usage
  files?: string[] // in uploads
}

const note = (n: Row): Row => ({
  createdAt: '2026-01-01T00:00:00.000Z',
  type: 'link',
  category: 'General',
  title: '',
  summary: '',
  tags: [],
  content: n.url ?? '',
  url: null,
  ai: {},
  ...n,
})

const SETTINGS = {
  llm: 'QWEN3',
  embed: 'GEMMA',
  vision: 'QWEN_VL',
  residency_llm: '',
  residency_embed: '',
  residency_vision: '',
  configured: 1,
  remote_llm: null,
  remote_embed: null,
  remote_vision: null,
  embed_recipe: null,
  embed_provider: null,
  backups: 1,
}

export function writeOldLibrary(
  dir: string,
  { notes = [], collections = [], chats = [], settings = {}, usage = 0, files = [] }: OldLibrary = {},
): { file: string; uploads: string } {
  const uploads = path.join(dir, 'uploads')
  mkdirSync(uploads, { recursive: true })
  for (const f of files) writeFileSync(path.join(uploads, f), f)
  const file = path.join(dir, 'kothai.db')
  const db = new DatabaseSync(file)
  db.exec(`
    CREATE TABLE notes (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL, embedding BLOB);
    CREATE TABLE collections (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
    CREATE TABLE chats (seq INTEGER NOT NULL, id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), llm TEXT NOT NULL, embed TEXT NOT NULL,
      vision TEXT NOT NULL, residency_llm TEXT NOT NULL, residency_embed TEXT NOT NULL, residency_vision TEXT NOT NULL,
      configured INTEGER NOT NULL DEFAULT 0, remote_llm TEXT, remote_embed TEXT, remote_vision TEXT, embed_recipe TEXT,
      embed_provider TEXT, backups INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE tag_vocab (tag TEXT PRIMARY KEY, embedding BLOB NOT NULL);
    CREATE TABLE ai_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, step TEXT NOT NULL,
      triggered_by TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, ok INTEGER NOT NULL, status INTEGER,
      input_tokens INTEGER, output_tokens INTEGER, cached_tokens INTEGER, reasoning_tokens INTEGER, cost_usd REAL,
      ms INTEGER NOT NULL)`)
  const addNote = db.prepare('INSERT INTO notes (id, data, embedding) VALUES (?, ?, ?)')
  for (const n of notes) addNote.run(String(n.id), JSON.stringify(note(n)), new Uint8Array(8))
  const addSpace = db.prepare('INSERT INTO collections (id, data) VALUES (?, ?)')
  const base = { createdAt: '2026-01-01T00:00:00.000Z', tags: [], itemIds: [], removedIds: [] }
  for (const c of collections) addSpace.run(String(c.id), JSON.stringify({ name: 'Space', ...base, ...c }))
  const addChat = db.prepare('INSERT INTO chats (seq, id, data) VALUES (?, ?, ?)')
  for (const [i, c] of chats.entries()) addChat.run(i + 1, String(c.id), JSON.stringify(c))
  if (settings) {
    const s = { ...SETTINGS, ...settings }
    db.prepare(`INSERT INTO settings (id, ${Object.keys(s)}) VALUES (1, ${Object.keys(s).map(() => '?')})`).run(
      ...Object.values(s).map(v => (typeof v === 'number' || v === null ? v : String(v))),
    )
  }
  for (let i = 0; i < usage; i++)
    db.prepare(
      "INSERT INTO ai_usage (at, step, triggered_by, provider, model, ok, cost_usd, ms) VALUES (?, 'classify', 'save', 'remote', 'm', 1, 0.5, 10)",
    ).run(i)
  db.close()
  return { file, uploads }
}
