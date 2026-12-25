-- foreign_keys: off
-- (The line above is read by migrate().)
--
-- An item's text can be a transcript: what was said in a video or an episode,
-- with its times. SQLite cannot alter a CHECK, so contents is rebuilt: create,
-- copy, drop, rename. Captions kept before this have no times, and stay
-- 'captions' until their video is fetched again.
CREATE TABLE contents_new (item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('page','captions','typed','article','file','transcript')), text TEXT NOT NULL,
  fetched_at TEXT);
INSERT INTO contents_new (item_id, source, text, fetched_at) SELECT item_id, source, text, fetched_at FROM contents;
DROP TABLE contents;
ALTER TABLE contents_new RENAME TO contents;
