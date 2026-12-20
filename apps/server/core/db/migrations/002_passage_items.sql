-- Which item a passage belongs to, without reading its text: a search for a
-- common word asks that of tens of thousands of them.
CREATE INDEX passages_items ON passages (id, user_id, item_id);
