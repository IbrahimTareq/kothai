-- The model that turns audio into text. NULL until one is chosen, which is not
-- the same as '' (switched off): an install connected before this gets its
-- service's own at the next start (nameSpeech in settings.ts), and only once.
ALTER TABLE settings ADD COLUMN speech TEXT;
