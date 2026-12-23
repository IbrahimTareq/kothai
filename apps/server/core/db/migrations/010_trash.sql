-- The trash. A deleted item keeps deleted_at, so every query that hides one
-- still does, and `trashed` says its content is still here to be restored.
ALTER TABLE items ADD COLUMN trashed INTEGER NOT NULL DEFAULT 0;
-- When the person last opened it, and last chose to keep it: what makes a save
-- old enough to offer for decluttering.
ALTER TABLE items ADD COLUMN opened_at TEXT;
ALTER TABLE items ADD COLUMN kept_at TEXT;
CREATE INDEX items_trash ON items (user_id, deleted_at) WHERE trashed = 1;
