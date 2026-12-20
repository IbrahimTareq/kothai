CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID; -- schema, changes, library_id
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT, created_at TEXT NOT NULL);

CREATE TABLE items (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,      -- insertion order breaks ties, as today
  id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('link','video')),
  url TEXT, canonical_url TEXT,
  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'General',
  note TEXT NOT NULL DEFAULT '', account TEXT,
  site_title TEXT, site_text TEXT, site_name TEXT, image_text TEXT, image_source TEXT,
  tags_edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, imported_at TEXT, updated_at TEXT NOT NULL,
  rev INTEGER NOT NULL, deleted_at TEXT,
  fetched_at TEXT, described_at TEXT, labelled_at TEXT, slides_checked_at TEXT,
  fetch_tries INTEGER NOT NULL DEFAULT 0);
CREATE INDEX items_board ON items (user_id, created_at DESC, seq DESC) WHERE deleted_at IS NULL;
CREATE INDEX items_changes ON items (user_id, rev);
CREATE INDEX items_url ON items (user_id, canonical_url);

CREATE TABLE item_tags (user_id TEXT NOT NULL, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (item_id, tag)) WITHOUT ROWID;
CREATE INDEX item_tags_by_tag ON item_tags (user_id, tag);
CREATE TABLE contents (item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('page','captions','typed')), text TEXT NOT NULL, fetched_at TEXT);
CREATE TABLE files (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT REFERENCES items(id) ON DELETE CASCADE, message_id TEXT REFERENCES chat_messages(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('thumb','slide','chat')), pos INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL, ratio REAL);               -- name: the file in data/uploads
CREATE INDEX files_by_item ON files (item_id, role, pos);

CREATE TABLE passages (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('card','note','image','body')), pos INTEGER NOT NULL, text TEXT NOT NULL);
CREATE INDEX passages_by_item ON passages (item_id);
CREATE VIRTUAL TABLE passage_words USING fts5(owner, text, content='',  contentless_delete=1,
  tokenize="unicode61 remove_diacritics 2 categories 'L* N* Co Mn Mc'");
CREATE TABLE vectors (user_id TEXT NOT NULL, model TEXT NOT NULL,
  passage_id INTEGER NOT NULL REFERENCES passages(id) ON DELETE CASCADE, v BLOB NOT NULL,
  PRIMARY KEY (user_id, model, passage_id)) WITHOUT ROWID;
CREATE TABLE tag_vectors (user_id TEXT NOT NULL, model TEXT NOT NULL, tag TEXT NOT NULL, v BLOB NOT NULL,
  PRIMARY KEY (user_id, model, tag)) WITHOUT ROWID;

CREATE TABLE spaces (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL,
  parent_id TEXT REFERENCES spaces(id), name TEXT NOT NULL, description TEXT,
  rule_tags TEXT NOT NULL DEFAULT '[]', canvas TEXT, created_at TEXT NOT NULL, rev INTEGER NOT NULL, deleted_at TEXT);
CREATE TABLE space_items (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('in','removed')), pos INTEGER NOT NULL,   -- highest first
  PRIMARY KEY (space_id, item_id)) WITHOUT ROWID;
CREATE TABLE chats (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, pos INTEGER NOT NULL);
CREATE TABLE chat_messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL, role TEXT NOT NULL CHECK (role IN ('user','ai')), text TEXT, sources TEXT, created_at TEXT);

CREATE TABLE jobs (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fetch','image','slides','describe','label','index')),
  lane TEXT NOT NULL CHECK (lane IN ('web','instagram','ai')),
  priority INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('waiting','running','failed')),
  attempts INTEGER NOT NULL DEFAULT 0, run_after INTEGER NOT NULL DEFAULT 0, lease_until INTEGER,
  reason TEXT NOT NULL, error TEXT);
CREATE UNIQUE INDEX jobs_one_waiting ON jobs (item_id, kind) WHERE state = 'waiting';
CREATE UNIQUE INDEX jobs_one_running ON jobs (item_id, kind) WHERE state = 'running';
CREATE INDEX jobs_by_item ON jobs (item_id);
CREATE INDEX jobs_next ON jobs (lane, state, priority DESC, id);
CREATE TABLE settings (user_id TEXT PRIMARY KEY, llm TEXT NOT NULL DEFAULT '', embed TEXT NOT NULL DEFAULT '',
  vision TEXT NOT NULL DEFAULT '', configured INTEGER NOT NULL DEFAULT 0, backups INTEGER NOT NULL DEFAULT 1);
-- One row per model call attempt. The counts are nullable because not every endpoint
-- reports them, and "not reported" must not sum as zero. triggered_by, because TRIGGER
-- is an SQL keyword.
CREATE TABLE ai_usage (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
  at INTEGER NOT NULL, step TEXT NOT NULL, triggered_by TEXT NOT NULL,
  provider TEXT NOT NULL, model TEXT NOT NULL, ok INTEGER NOT NULL, status INTEGER,
  input_tokens INTEGER, output_tokens INTEGER, cached_tokens INTEGER, reasoning_tokens INTEGER,
  cost_usd REAL, ms INTEGER NOT NULL);
CREATE INDEX ai_usage_at ON ai_usage (at);

INSERT INTO meta VALUES ('schema', '0'), ('changes', '0'), ('library_id', lower(hex(randomblob(16))));
