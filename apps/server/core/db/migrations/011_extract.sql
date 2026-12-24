-- foreign_keys: off
-- (The line above is read by migrate(): dropping the old passages table with
-- enforcement on would cascade into vectors and lose every one of them.)
--
-- What extraction needs from the schema: a table of the things found in a save,
-- a passage kind and a file role for them, and a job kind that takes the place
-- of 'describe'. SQLite cannot alter a CHECK, so passages, files and jobs are
-- rebuilt: create, copy, drop, rename.

CREATE TABLE found (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('place','recipe','film','book','product')),
  pos INTEGER NOT NULL,            -- the order the post gives them in
  name TEXT NOT NULL,              -- "Pushing Coffee", "Nabidh", "Grumpy Monkey"
  city TEXT,                       -- places only: what the Places list filters by
  details TEXT NOT NULL DEFAULT '{}', -- JSON, by kind
  seen_in TEXT NOT NULL CHECK (seen_in IN ('caption','pictures','video')),
  frame_at REAL,                   -- seen_in = 'video': seconds into the video of the frame it was read from
  frame_file TEXT REFERENCES files(id) ON DELETE SET NULL, -- that frame, kept (files role 'frame')
  removed_at TEXT                  -- set when the person removes it; the row stays
);
CREATE INDEX found_by_item ON found (item_id, pos);
CREATE INDEX found_places ON found (user_id, kind, city) WHERE removed_at IS NULL;

-- Every id is copied: passage_words rows and vectors point at passages by it.
CREATE TABLE passages_new (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('card','note','image','body','highlight','found')), pos INTEGER NOT NULL,
  text TEXT NOT NULL, page INTEGER, at INTEGER, found_id INTEGER REFERENCES found(id) ON DELETE CASCADE);
INSERT INTO passages_new (id, user_id, item_id, kind, pos, text, page, at)
  SELECT id, user_id, item_id, kind, pos, text, page, at FROM passages;
DROP TABLE passages;
ALTER TABLE passages_new RENAME TO passages;
CREATE INDEX passages_by_item ON passages (item_id);
CREATE INDEX passages_items ON passages (id, user_id, item_id);

CREATE TABLE files_new (id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT REFERENCES items(id) ON DELETE CASCADE, message_id TEXT REFERENCES chat_messages(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('thumb','slide','chat','original','inline','frame')),
  pos INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, ratio REAL); -- name: the file in data/uploads
INSERT INTO files_new (id, user_id, item_id, message_id, role, pos, name, ratio)
  SELECT id, user_id, item_id, message_id, role, pos, name, ratio FROM files;
DROP TABLE files;
ALTER TABLE files_new RENAME TO files;
CREATE INDEX files_by_item ON files (item_id, role, pos);

-- 'describe' has no handler any more, and a job left in the list would be
-- claimed with nothing to run it, as with 'slides' in 009.
DELETE FROM jobs WHERE kind IN ('describe','slides');
CREATE TABLE jobs_new (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fetch','image','extract','label','index','read','points')),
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

-- described_at is dropped, not renamed. Renamed, it would mark every save the
-- old step described as already extracted, the travel videos that extraction is
-- most wanted for among them.
ALTER TABLE items ADD COLUMN extracted_at TEXT;
ALTER TABLE items DROP COLUMN described_at;
