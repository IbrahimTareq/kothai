-- More than one person in a library. `library` is the user whose library this
-- one shares, null for the owner's own row: items, spaces and files keep the
-- owner's id, so nothing that reads the library had to change.
ALTER TABLE users ADD COLUMN library TEXT REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX users_library ON users (library);
-- A link that adds someone, kept as a hash like every other way in.
CREATE TABLE invites (id TEXT PRIMARY KEY, library TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
