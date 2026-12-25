-- An answer whose saves are the answer ("show me cricut videos"): its `sources`
-- are the ones shown, in order. JSON, packages/api's Shown; null for one in words.
ALTER TABLE chat_messages ADD COLUMN show TEXT;
