CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('base_domain', ''), ('admin_subdomain', 'drop'), ('preview_prefix', 'p-'),
  ('default_ttl', '7d'), ('max_upload_mb', '25');

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  system TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE TABLE IF NOT EXISTS device_codes (
  code TEXT PRIMARY KEY,
  poll_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  system TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  approved_at INTEGER
);
CREATE INDEX IF NOT EXISTS device_codes_expiry ON device_codes(expires_at);

CREATE TABLE IF NOT EXISTS sites (
  slug TEXT PRIMARY KEY,
  version TEXT NOT NULL UNIQUE,
  root TEXT NOT NULL DEFAULT '',
  owner_id TEXT,
  source TEXT NOT NULL,
  files INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sites_expiry ON sites(expires_at) WHERE is_pinned = 0;

-- A failed upload or interrupted cleanup must never leave a publicly routable version.
CREATE TABLE IF NOT EXISTS garbage (
  version TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  due_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS garbage_due ON garbage(due_at);
