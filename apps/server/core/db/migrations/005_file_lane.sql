-- Reading a PDF holds the whole document in memory, so those jobs get a lane of
-- their own, one at a time. SQLite cannot alter a CHECK, so jobs is rebuilt.
-- Nothing references jobs, so the drop cascades into nothing and this step
-- runs with foreign keys on, like any other.

CREATE TABLE jobs_new (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fetch','image','slides','describe','label','index','read')),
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
