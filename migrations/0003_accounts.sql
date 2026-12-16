CREATE TABLE IF NOT EXISTS administrator (
  id INTEGER PRIMARY KEY CHECK (id=1),
  username TEXT,
  password_hash TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  setup_hash TEXT,
  setup_expires_at INTEGER,
  CHECK ((username IS NULL) = (password_hash IS NULL)),
  CHECK (username IS NULL OR setup_hash IS NULL)
);
INSERT OR IGNORE INTO administrator(id) VALUES (1);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  origin TEXT NOT NULL,
  revision INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_session_expiry ON admin_sessions(expires_at);
