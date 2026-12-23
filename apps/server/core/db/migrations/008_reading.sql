-- foreign_keys: off
-- (The line above is read by migrate(): dropping the old passages table with
-- enforcement on would cascade into vectors and lose every one of them.)
--
-- What reading needs from the schema: highlights, key points, and a passage
-- kind and a job kind for them. SQLite cannot alter a CHECK, so passages and
-- jobs are rebuilt: create, copy, drop, rename.

-- start and end are offsets into contents.text as stored, the same convention
-- as passages.at. Both are NULL once the quote is no longer in the text.
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  quote TEXT NOT NULL,          -- contents.text[start..end] as stored when made
  prefix TEXT NOT NULL DEFAULT '', -- up to 32 characters of stored text before
  suffix TEXT NOT NULL DEFAULT '', -- up to 32 characters after
  start INTEGER,                -- offset into contents.text as stored; NULL = not found
  "end" INTEGER,                -- in the current text; see Re-anchoring
  page INTEGER,                 -- PDFs only: the page the quote starts on
  created_at TEXT NOT NULL
);
CREATE INDEX annotations_by_item ON annotations (item_id, start);

-- Newline-separated, '' for none. pointed_at marks the step done, as
-- labelled_at does.
ALTER TABLE items ADD COLUMN points TEXT NOT NULL DEFAULT '';
ALTER TABLE items ADD COLUMN pointed_at TEXT;

-- Every id is copied: passage_words rows and vectors point at passages by it.
CREATE TABLE passages_new (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('card','note','image','body','highlight')), pos INTEGER NOT NULL,
  text TEXT NOT NULL, page INTEGER, at INTEGER);
INSERT INTO passages_new (id, user_id, item_id, kind, pos, text, page, at)
  SELECT id, user_id, item_id, kind, pos, text, page, at FROM passages;
DROP TABLE passages;
ALTER TABLE passages_new RENAME TO passages;
CREATE INDEX passages_by_item ON passages (item_id);
CREATE INDEX passages_items ON passages (id, user_id, item_id);

CREATE TABLE jobs_new (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fetch','image','slides','describe','label','index','read','points')),
  lane TEXT NOT NULL CHECK (lane IN ('web','instagram','ai','file')),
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
