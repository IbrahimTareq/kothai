-- foreign_keys: off
-- (The line above is read by migrate(): dropping the old items table with
-- enforcement on would cascade into every child table and empty the library.)
--
-- Images, PDFs and notes join links and videos. SQLite cannot alter a CHECK, so
-- the four tables whose CHECKs widen are rebuilt: create, copy, drop, rename.
-- client_id is the id the app gave a save before it reached the server, so a
-- save sent twice over a bad connection is stored once.

CREATE TABLE items_new (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('link','video','image','pdf','note')),
  url TEXT, canonical_url TEXT,
  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'General',
  note TEXT NOT NULL DEFAULT '', account TEXT,
  site_title TEXT, site_text TEXT, site_name TEXT, image_text TEXT, image_source TEXT,
  tags_edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, imported_at TEXT, updated_at TEXT NOT NULL,
  rev INTEGER NOT NULL, deleted_at TEXT,
  fetched_at TEXT, described_at TEXT, labelled_at TEXT, slides_checked_at TEXT,
  fetch_tries INTEGER NOT NULL DEFAULT 0,
  client_id TEXT);
INSERT INTO items_new (seq, id, user_id, type, url, canonical_url, title, summary, category, note, account,
  site_title, site_text, site_name, image_text, image_source, tags_edited, created_at, imported_at, updated_at,
  rev, deleted_at, fetched_at, described_at, labelled_at, slides_checked_at, fetch_tries)
SELECT seq, id, user_id, type, url, canonical_url, title, summary, category, note, account,
  site_title, site_text, site_name, image_text, image_source, tags_edited, created_at, imported_at, updated_at,
  rev, deleted_at, fetched_at, described_at, labelled_at, slides_checked_at, fetch_tries FROM items;
-- The copy only advances the counter to the highest seq left, so a deleted
-- item above it would have its number handed out again: keep the old counter.
DELETE FROM sqlite_sequence WHERE name = 'items_new';
UPDATE sqlite_sequence SET name = 'items_new' WHERE name = 'items';
DROP TABLE items;
ALTER TABLE items_new RENAME TO items;
CREATE INDEX items_board ON items (user_id, created_at DESC, seq DESC) WHERE deleted_at IS NULL;
CREATE INDEX items_changes ON items (user_id, rev);
CREATE INDEX items_url ON items (user_id, canonical_url);
CREATE UNIQUE INDEX items_client ON items (user_id, client_id) WHERE client_id IS NOT NULL;

CREATE TABLE contents_new (item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('page','captions','typed','article','file')), text TEXT NOT NULL,
  fetched_at TEXT);
INSERT INTO contents_new (item_id, source, text, fetched_at) SELECT item_id, source, text, fetched_at FROM contents;
DROP TABLE contents;
ALTER TABLE contents_new RENAME TO contents;

CREATE TABLE files_new (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT REFERENCES items(id) ON DELETE CASCADE, message_id TEXT REFERENCES chat_messages(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('thumb','slide','chat','original','inline')), pos INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL, ratio REAL);               -- name: the file in data/uploads
INSERT INTO files_new (id, user_id, item_id, message_id, role, pos, name, ratio)
  SELECT id, user_id, item_id, message_id, role, pos, name, ratio FROM files;
DROP TABLE files;
ALTER TABLE files_new RENAME TO files;
CREATE INDEX files_by_item ON files (item_id, role, pos);

CREATE TABLE jobs_new (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fetch','image','slides','describe','label','index','read')),
  lane TEXT NOT NULL CHECK (lane IN ('web','instagram','ai')),
  priority INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('waiting','running','failed')),
  attempts INTEGER NOT NULL DEFAULT 0, run_after INTEGER NOT NULL DEFAULT 0, lease_until INTEGER,
  reason TEXT NOT NULL, error TEXT);
INSERT INTO jobs_new (id, user_id, item_id, kind, lane, priority, state, attempts, run_after, lease_until, reason, error)
  SELECT id, user_id, item_id, kind, lane, priority, state, attempts, run_after, lease_until, reason, error FROM jobs;
DROP TABLE jobs;
ALTER TABLE jobs_new RENAME TO jobs;
CREATE UNIQUE INDEX jobs_one_waiting ON jobs (item_id, kind) WHERE state = 'waiting';
CREATE UNIQUE INDEX jobs_one_running ON jobs (item_id, kind) WHERE state = 'running';
CREATE INDEX jobs_by_item ON jobs (item_id);
CREATE INDEX jobs_next ON jobs (lane, state, priority DESC, id);
