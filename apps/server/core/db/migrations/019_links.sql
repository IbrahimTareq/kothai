-- foreign_keys: off
-- (The line above is read by migrate().)
--
-- A save can name links: a website, an app, an open-source project. A post of
-- sixty of them in its pictures had none on its card. SQLite cannot alter a
-- CHECK, so found is rebuilt: create, copy, drop, rename. Every id is copied:
-- passages point at finds by it.
CREATE TABLE found_new (
  id INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('place','recipe','film','book','product','link')),
  pos INTEGER NOT NULL,
  name TEXT NOT NULL,
  city TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  seen_in TEXT NOT NULL CHECK (seen_in IN ('caption','pictures','video')),
  frame_at REAL,
  frame_file TEXT REFERENCES files(id) ON DELETE SET NULL,
  removed_at TEXT
);
INSERT INTO found_new (id, user_id, item_id, kind, pos, name, city, details, seen_in, frame_at, frame_file, removed_at)
  SELECT id, user_id, item_id, kind, pos, name, city, details, seen_in, frame_at, frame_file, removed_at FROM found;
DROP TABLE found;
ALTER TABLE found_new RENAME TO found;
CREATE INDEX found_by_item ON found (item_id, pos);
CREATE INDEX found_places ON found (user_id, kind, city) WHERE removed_at IS NULL;
