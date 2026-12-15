import type { D1Database } from "@cloudflare/workers-types";
import type { Site } from "../../shared/types";
import type { AppContext, Env } from "../env";
import type { StorageAdapter } from "../storage/adapter";
import { previewUrl } from "./settings";

export interface SiteRow extends Omit<Site, "url" | "is_pinned" | "is_locked"> {
  version: string;
  root: string;
  owner_id: string | null;
  is_pinned: number;
  is_locked: number;
}

export function describe(c: AppContext, row: SiteRow): Site {
  return {
    slug: row.slug,
    url: previewUrl(row.slug, c.var.settings, c.var.url),
    source: row.source,
    files: row.files,
    bytes: row.bytes,
    created_at: row.created_at,
    updated_at: row.updated_at,
    expires_at: row.expires_at,
    is_pinned: Boolean(row.is_pinned),
    is_locked: Boolean(row.is_locked),
  };
}
export function findSite(db: D1Database, slug: string) {
  return db.prepare("SELECT * FROM sites WHERE slug = ?").bind(slug).first<SiteRow>();
}
export function expired(site: SiteRow, now = Date.now()) {
  return !site.is_pinned && site.expires_at !== null && site.expires_at <= now;
}
type Version = Pick<SiteRow, "slug" | "version">;
export function directory(site: Version) {
  return `${site.slug}/${site.version}/`;
}

// Keep a retryable tombstone until all objects for this immutable version are gone.
export async function purge(db: D1Database, storage: StorageAdapter, site: Version) {
  await storage.deletePrefix(directory(site));
  await db.prepare("DELETE FROM garbage WHERE version = ?").bind(site.version).run();
}

export async function commit(db: D1Database, site: SiteRow, previous?: SiteRow | null) {
  const values = [
    site.version,
    site.root,
    site.source,
    site.files,
    site.bytes,
    site.updated_at,
    site.expires_at,
    site.is_pinned,
    site.slug,
  ];
  const change = previous
    ? db
        .prepare(
          `UPDATE sites SET version=?, root=?, source=?, files=?, bytes=?, updated_at=?, expires_at=?, is_pinned=?
        WHERE slug=? AND version=? AND is_locked=0 AND is_pinned=?
        AND EXISTS (SELECT 1 FROM garbage WHERE version=? AND due_at>?)`,
        )
        .bind(...values, previous.version, previous.is_pinned, site.version, Date.now())
    : db
        .prepare(
          `INSERT OR IGNORE INTO sites
        (version,root,source,files,bytes,updated_at,expires_at,is_pinned,slug,owner_id,created_at)
        SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM garbage WHERE version=? AND due_at>?)`,
        )
        .bind(...values, site.owner_id, site.created_at, site.version, Date.now());
  const statements = [
    change,
    db
      .prepare("DELETE FROM garbage WHERE version=? AND EXISTS (SELECT 1 FROM sites WHERE version=?)")
      .bind(site.version, site.version),
  ];
  if (previous)
    statements.push(
      db
        .prepare(
          `INSERT INTO garbage (slug,version,due_at)
    SELECT slug, ?, 0 FROM sites WHERE version = ?`,
        )
        .bind(previous.version, site.version),
    );
  const [result] = await db.batch(statements);
  return result!.meta.changes === 1;
}

export async function removeSite(
  db: D1Database,
  storage: StorageAdapter,
  row: SiteRow,
  reason: "expired" | "admin" | "device",
) {
  const condition =
    reason === "expired"
      ? " AND is_pinned=0 AND expires_at<=?"
      : reason === "device"
        ? " AND is_locked=0"
        : "";
  const params = [row.slug, row.version, ...(reason === "expired" ? [Date.now()] : [])];
  const where = " WHERE slug=? AND version=?" + condition;
  const [, removed] = await db.batch([
    db
      .prepare("INSERT INTO garbage (slug,version,due_at) SELECT slug,version,0 FROM sites" + where)
      .bind(...params),
    db.prepare("DELETE FROM sites" + where).bind(...params),
  ]);
  if (removed!.meta.changes) await purge(db, storage, row);
  return Boolean(removed!.meta.changes);
}

export async function collectExpired(db: Env["DB"], storage: StorageAdapter) {
  const now = Date.now();
  await db.prepare("DELETE FROM device_codes WHERE expires_at <= ?").bind(now).run();
  const { results: stale } = await db
    .prepare("SELECT slug,version FROM garbage WHERE due_at <= ? LIMIT 4")
    .bind(now)
    .all<Version>();
  for (const item of stale) await purge(db, storage, item);
  const { results } = await db
    .prepare("SELECT * FROM sites WHERE is_pinned=0 AND expires_at<=? ORDER BY expires_at LIMIT 6")
    .bind(now)
    .all<SiteRow>();
  for (const row of results) await removeSite(db, storage, row, "expired");
}
