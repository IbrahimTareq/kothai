-- foreign_keys: off
-- (The line above is read by migrate(): dropping the old items table with
-- enforcement on would cascade into every child table and empty the library.)
--
-- An audio file can be saved, and a job turns audio into text, in a lane of its
-- own. SQLite cannot alter a CHECK, so items and jobs are rebuilt: create, copy,
-- drop, rename.
CREATE TABLE items_new (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('link','video','image','pdf','note','audio')),
  url TEXT, canonical_url TEXT,
  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'General',
  note TEXT NOT NULL DEFAULT '', account TEXT,
  site_title TEXT, site_text TEXT, site_name TEXT, image_text TEXT, image_source TEXT,
  tags_edited INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, imported_at TEXT, updated_at TEXT NOT NULL,
  rev INTEGER NOT NULL, deleted_at TEXT,
  fetched_at TEXT, labelled_at TEXT, slides_checked_at TEXT,
  fetch_tries INTEGER NOT NULL DEFAULT 0,
  client_id TEXT, points TEXT NOT NULL DEFAULT '', pointed_at TEXT, trashed INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT, kept_at TEXT, extracted_at TEXT,
  audio_url TEXT, audio_seconds INTEGER, audio_note TEXT, transcribed_at TEXT);
INSERT INTO items_new (seq, id, user_id, type, url, canonical_url, title, summary, category, note, account,
  site_title, site_text, site_name, image_text, image_source, tags_edited, created_at, imported_at, updated_at,
  rev, deleted_at, fetched_at, labelled_at, slides_checked_at, fetch_tries, client_id, points, pointed_at, trashed,
  opened_at, kept_at, extracted_at, audio_url, audio_seconds, audio_note, transcribed_at)
SELECT seq, id, user_id, type, url, canonical_url, title, summary, category, note, account,
  site_title, site_text, site_name, image_text, image_source, tags_edited, created_at, imported_at, updated_at,
  rev, deleted_at, fetched_at, labelled_at, slides_checked_at, fetch_tries, client_id, points, pointed_at, trashed,
  opened_at, kept_at, extracted_at, audio_url, audio_seconds, audio_note, transcribed_at FROM items;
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
CREATE INDEX items_trash ON items (user_id, deleted_at) WHERE trashed = 1;

CREATE TABLE jobs_new (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fetch','image','extract','label','index','read','points','transcribe')),
  lane TEXT NOT NULL CHECK (lane IN ('web','instagram','ai','file','audio')),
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
