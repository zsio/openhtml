-- Keep the original sites row and R2 prefix as the live projection.
CREATE TABLE IF NOT EXISTS policies (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL DEFAULT 1,
  retain INTEGER NOT NULL DEFAULT 3 CHECK(retain BETWEEN 1 AND 20),
  cache TEXT NOT NULL DEFAULT 'revalidate',
  max_files INTEGER NOT NULL DEFAULT 500,
  max_file_mb INTEGER NOT NULL DEFAULT 20,
  max_expanded_mb INTEGER NOT NULL DEFAULT 100
);
INSERT OR IGNORE INTO policies(id) VALUES(1);

CREATE TABLE IF NOT EXISTS profiles (
  slug TEXT PRIMARY KEY REFERENCES sites(slug) ON DELETE CASCADE,
  site_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
  revision INTEGER NOT NULL DEFAULT 1,
  auth_revision INTEGER NOT NULL DEFAULT 1,
  password_hash TEXT,
  admin_protected INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0,
  title TEXT,
  note TEXT,
  retain INTEGER CHECK(retain BETWEEN 1 AND 20),
  cache TEXT,
  max_files INTEGER,
  max_file_mb INTEGER,
  max_upload_mb INTEGER,
  max_expanded_mb INTEGER
);
INSERT OR IGNORE INTO profiles(slug) SELECT slug FROM sites;

CREATE TABLE IF NOT EXISTS versions (
  version TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES profiles(site_id) ON DELETE CASCADE,
  root TEXT NOT NULL,
  source TEXT NOT NULL,
  files INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  published_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS versions_by_site ON versions(site_id,published_at DESC);
INSERT OR IGNORE INTO versions
SELECT version, site_id, root, source, files, bytes, updated_at FROM sites JOIN profiles USING(slug);

CREATE TABLE IF NOT EXISTS uploads (
  upload_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  slug TEXT NOT NULL,
  site_id TEXT,
  revision INTEGER,
  policy_revision INTEGER NOT NULL,
  options TEXT NOT NULL,
  status TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS uploads_expiry ON uploads(expires_at);

CREATE TABLE IF NOT EXISTS visits (
  host TEXT PRIMARY KEY,
  site_id TEXT NOT NULL REFERENCES profiles(site_id) ON DELETE CASCADE,
  version TEXT NOT NULL REFERENCES versions(version) ON DELETE CASCADE,
  auth_revision INTEGER NOT NULL,
  ticket_hash TEXT UNIQUE,
  cookie_hash TEXT,
  history_actor TEXT,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS visits_expiry ON visits(expires_at);

CREATE TABLE IF NOT EXISTS attempts (
  bucket TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
