-- A save from before Kothai listed what a save names (011) is read by itself when
-- it is opened, or with all the others from Settings: its words and its cover,
-- and not the video they stand for. That is not extracted_at: "Look" can still
-- fetch the video and read it.
ALTER TABLE items ADD COLUMN glanced_at TEXT;
