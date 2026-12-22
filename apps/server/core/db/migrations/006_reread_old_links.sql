-- Links saved before saves kept a full copy hold the page's text at best, so
-- each is read once more. A migration is what makes it once: it runs at the
-- next start, and on an older backup when that is restored, and never again.
--
-- Instagram, TikTok and YouTube are left out: what their pages give is captions
-- and the platform's own description, not an article.
--
-- 'boot' work keeps the card's title and asks no model to label it
-- (understand/fetch.ts, understand/next-step.ts). 10 is PRIORITY.bulk.

CREATE TEMP TABLE reread AS
  SELECT i.id, i.user_id FROM items i LEFT JOIN contents c ON c.item_id = i.id
   WHERE i.url IS NOT NULL AND i.deleted_at IS NULL AND (c.source IS NULL OR c.source = 'page')
     AND i.canonical_url NOT LIKE 'instagram:%' AND i.canonical_url NOT LIKE 'tiktok:%'
     AND i.canonical_url NOT LIKE 'youtube.com/%' AND i.canonical_url NOT LIKE 'm.youtube.com/%'
     AND i.canonical_url NOT LIKE 'music.youtube.com/%' AND i.canonical_url NOT LIKE 'youtu.be/%';

-- A fetch that had failed is replaced, as queue() replaces one (db/jobs.ts).
-- Kept beside the new job, "Try failed again" would make a second waiting one,
-- which jobs_one_waiting refuses.
DELETE FROM jobs WHERE kind = 'fetch' AND state = 'failed' AND item_id IN (SELECT id FROM reread);

UPDATE items SET fetch_tries = 0 WHERE id IN (SELECT id FROM reread);

-- WHERE true: without a WHERE, SQLite reads ON CONFLICT as part of the SELECT.
INSERT INTO jobs (user_id, item_id, kind, lane, priority, state, run_after, reason)
  SELECT user_id, id, 'fetch', 'web', 10, 'waiting', 0, 'boot' FROM reread WHERE true
  ON CONFLICT DO NOTHING;

DROP TABLE reread;
