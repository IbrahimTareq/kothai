-- What search needs from the schema.
--
-- Where in its source a passage is, so a result can point at the place: the
-- page of a PDF, the time in a video. Both are empty for every passage there
-- is now. Nullable columns need no rebuild of passages, so no passage id
-- changes and the word index and vectors stay matched to their passages.
ALTER TABLE passages ADD COLUMN page INTEGER;
ALTER TABLE passages ADD COLUMN at INTEGER;

-- A key gets a third scope, 'mcp'. SQLite cannot alter a CHECK, so sessions is
-- rebuilt: create, copy, drop, rename, keeping every id and token hash, so no
-- browser is signed out and no key stops working. Nothing references sessions,
-- so the drop cascades into nothing and this step runs with foreign keys on.
CREATE TABLE sessions_new (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('browser','key','reset')),
  name TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL CHECK (scope IN ('save','full','mcp')),
  created_at TEXT NOT NULL, last_used_at TEXT, expires_at TEXT);
INSERT INTO sessions_new (id, user_id, token_hash, kind, name, scope, created_at, last_used_at, expires_at)
  SELECT id, user_id, token_hash, kind, name, scope, created_at, last_used_at, expires_at FROM sessions;
DROP TABLE sessions;
ALTER TABLE sessions_new RENAME TO sessions;
CREATE INDEX sessions_users ON sessions (user_id, kind);

-- The score below which a match by meaning is not shown, measured on the
-- library itself; floor_key says what it was measured with, and floor_items how
-- many items there were then, which is how "every 200 new items" is known.
ALTER TABLE settings ADD COLUMN floor REAL;
ALTER TABLE settings ADD COLUMN floor_key TEXT;
ALTER TABLE settings ADD COLUMN floor_items INTEGER;

-- A PDF's text was stored without saying which page each part is on, so each
-- is read once more. As in 006, a restored or moved library does not get the
-- re-read, and a read that was running is left to that job.
--
-- 'boot' work keeps the card's title and asks no model to label it
-- (understand/read.ts, understand/next-step.ts). 10 is PRIORITY.bulk.
CREATE TEMP TABLE reread AS
  SELECT i.id, i.user_id FROM items i JOIN contents c ON c.item_id = i.id
   WHERE c.source = 'file' AND i.deleted_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.item_id = i.id AND j.kind = 'read' AND j.state = 'running');

-- A read that had failed is replaced, as queue() replaces one (db/jobs.ts):
-- kept beside the new job, "Try failed again" would break jobs_one_waiting.
DELETE FROM jobs WHERE kind = 'read' AND state = 'failed' AND item_id IN (SELECT id FROM reread);

-- WHERE true: without a WHERE, SQLite reads ON CONFLICT as part of the SELECT.
INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, run_after, reason)
  SELECT user_id, id, 'read', 'file', 10, 'waiting', 0, 'boot' FROM reread WHERE true
  ON CONFLICT DO NOTHING;

DROP TABLE reread;
