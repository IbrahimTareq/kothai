-- A chat can be about one save. It outlives the save, as every chat does.
ALTER TABLE chats ADD COLUMN item_id TEXT REFERENCES items(id) ON DELETE SET NULL;
CREATE INDEX chats_by_item ON chats (item_id, pos);
