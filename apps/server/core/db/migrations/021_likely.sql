-- Whether a save from before 011 looks to name a place, a book, a link … at all
-- (understand/next-step.ts). Every one was read on its first opening, and in a
-- sample of 60 a read found something in 22. Null: not asked yet.
ALTER TABLE items ADD COLUMN likely INTEGER;
