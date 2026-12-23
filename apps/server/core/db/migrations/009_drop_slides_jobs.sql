-- Slides now come with every fetch of an Instagram post (links/post.ts), so the
-- job that fetched them when a post was opened is gone. A waiting or failed one
-- left in the list would be claimed with no handler to run it.
DELETE FROM jobs WHERE kind = 'slides';
