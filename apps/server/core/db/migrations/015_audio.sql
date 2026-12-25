-- A saved episode: where its audio plays from, how long it is, what there is to
-- say of it to the person ("Spotify doesn't let…"), and when it was transcribed.
ALTER TABLE items ADD COLUMN audio_url TEXT;
ALTER TABLE items ADD COLUMN audio_seconds INTEGER;
ALTER TABLE items ADD COLUMN audio_note TEXT;
ALTER TABLE items ADD COLUMN transcribed_at TEXT;
