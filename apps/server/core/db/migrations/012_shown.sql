-- What "Worth another look" showed each week. Kept, so that every device shows
-- the same three all week, and none of them comes round again for a year.
CREATE TABLE shown (
  user_id TEXT NOT NULL,
  week TEXT NOT NULL,              -- its Monday
  pos INTEGER NOT NULL,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  because_id TEXT REFERENCES items(id) ON DELETE SET NULL, -- the recent save it is like
  shown_at TEXT NOT NULL,
  opened_at TEXT,                  -- first opened within seven days of shown_at
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, week, pos)) WITHOUT ROWID;
CREATE INDEX shown_by_item ON shown (item_id);
CREATE INDEX shown_by_reason ON shown (because_id);
