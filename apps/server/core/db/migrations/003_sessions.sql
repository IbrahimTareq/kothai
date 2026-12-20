-- Browsers, keys and password-reset links alike: only a hash of each token is
-- kept, so a copied data folder opens nothing. A key never expires; a browser
-- lasts a year from its last use; a reset link an hour.
CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('browser','key','reset')),
  name TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL CHECK (scope IN ('save','full')),
  created_at TEXT NOT NULL, last_used_at TEXT, expires_at TEXT);
CREATE INDEX sessions_users ON sessions (user_id, kind);
