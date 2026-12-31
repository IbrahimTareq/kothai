-- When the automatic backup is made and how many are kept (backups.ts). The
-- hour is a wall clock's, so it is stored with the time zone it was picked in.
ALTER TABLE settings ADD COLUMN backup_every TEXT NOT NULL DEFAULT 'day' CHECK (backup_every IN ('day','week','month'));
ALTER TABLE settings ADD COLUMN backup_weekday INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN backup_hour INTEGER NOT NULL DEFAULT 3;
ALTER TABLE settings ADD COLUMN backup_zone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE settings ADD COLUMN backup_keep INTEGER NOT NULL DEFAULT 5;
