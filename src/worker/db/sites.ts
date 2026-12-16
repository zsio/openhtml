import type { D1Database } from "@cloudflare/workers-types";
import type { Site } from "../../shared/types";
import type { AppContext, Env } from "../env";
import type { StorageAdapter } from "../storage/adapter";
import { previewUrl } from "./settings";

export interface Content {
  version: string;
  root: string;
  source: string;
  files: number;
  bytes: number;
}
export interface Live extends Content {
  slug: string;
  owner_id: string | null;
  is_pinned: number;
  is_locked: number;
  created_at: number;
  updated_at: number;
  expires_at: number | null;
}
export interface SiteRow extends Live {
  site_id: string;
  revision: number;
  suspended: number;
  password_hash: string | null;
  auth_revision: number;
  admin_protected: number;
  title: string | null;
  note: string | null;
  retain: number | null;
  cache: string | null;
  max_files: number | null;
  max_file_mb: number | null;
  max_upload_mb: number | null;
  max_expanded_mb: number | null;
}
export const siteQuery = "SELECT * FROM sites JOIN profiles USING(slug)";
export function describe(c: AppContext, row: SiteRow): Site {
  return {
    max_files: row.max_files,
    max_upload_mb: row.max_upload_mb,
    max_file_mb: row.max_file_mb,
    max_expanded_mb: row.max_expanded_mb,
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
    site_id: row.site_id,
    revision: row.revision,
    current_version_id: row.version,
    retain: row.retain,
    title: row.title,
    note: row.note,
    cache: row.cache,
    suspended: Boolean(row.suspended),
    protected: Boolean(row.password_hash),
  };
}
export function findSite(db: D1Database, slug: string) {
  return db
    .prepare(siteQuery + " WHERE slug = ?")
    .bind(slug)
    .first<SiteRow>();
}
export function expired(site: Live, now = Date.now()) {
  return !site.is_pinned && site.expires_at !== null && site.expires_at <= now;
}
type Version = Pick<Live, "slug" | "version">;
export function directory(site: Version) {
  return `${site.slug}/${site.version}/`;
}

export async function purge(db: D1Database, storage: StorageAdapter, site: Version) {
  const safe = await db
    .prepare(
      `SELECT 1 FROM garbage WHERE version=?1 AND slug=?2
    AND NOT EXISTS(SELECT 1 FROM versions WHERE version=?1)
    AND NOT EXISTS(SELECT 1 FROM sites WHERE version=?1)`,
    )
    .bind(site.version, site.slug)
    .first();
  if (!safe) return;
  await storage.deletePrefix(directory(site));
  await db.prepare("DELETE FROM garbage WHERE version = ?").bind(site.version).run();
}

// Only retired, unreferenced content can reach the garbage queue.
export function prune(db: D1Database, id: string, published?: string) {
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO garbage(slug,version,due_at)
      SELECT slug,v.version,0 FROM versions v JOIN profiles p USING(site_id) JOIN sites s USING(slug)
      WHERE site_id=?1 AND (?2 IS NULL OR s.version=?2) AND v.version<>s.version ORDER BY v.published_at DESC,v.rowid DESC
      LIMIT -1 OFFSET COALESCE((SELECT retain FROM profiles WHERE site_id=?1),(SELECT retain FROM policies))-1`,
      )
      .bind(id, published ?? null),
    db
      .prepare(
        "DELETE FROM versions WHERE site_id=? AND version IN (SELECT version FROM garbage WHERE due_at=0)",
      )
      .bind(id),
  ];
}

export async function commit(
  db: D1Database,
  site: Live,
  previous: SiteRow | null,
  device: string | null,
  policyRevision: number,
  uploadId?: string,
  fields: Record<string, string | number | null> = {},
) {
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
  const id = previous?.site_id ?? crypto.randomUUID();
  const valid = `(SELECT revision FROM policies)=? AND EXISTS (SELECT 1 FROM garbage WHERE version=? AND due_at>?)
      AND (? IS NULL OR EXISTS(SELECT 1 FROM devices WHERE id=?))`;
  const guard = [policyRevision, site.version, Date.now(), device, device];
  const change = previous
    ? db
        .prepare(
          `UPDATE sites SET version=?, root=?, source=?, files=?, bytes=?, updated_at=?, expires_at=?, is_pinned=?
        WHERE slug=? AND version=? AND is_locked=0 AND is_pinned=? AND owner_id IS ?
        AND (expires_at IS NULL OR expires_at>?) AND EXISTS
        (SELECT 1 FROM profiles WHERE slug=sites.slug AND site_id=? AND revision=? AND suspended=0) AND ${valid}`,
        )
        .bind(
          ...values,
          previous.version,
          previous.is_pinned,
          previous.owner_id,
          Date.now(),
          id,
          previous.revision,
          ...guard,
        )
    : db
        .prepare(
          `INSERT OR IGNORE INTO sites
        (version,root,source,files,bytes,updated_at,expires_at,is_pinned,slug,owner_id,created_at)
        SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${valid}`,
        )
        .bind(...values, site.owner_id, site.created_at, ...guard);
  const keys = Object.keys(fields);
  if (keys.some((key) => !["password_hash", "auth_revision", "admin_protected", "title"].includes(key)))
    throw new Error("Invalid publication fields");
  const [result] = await db.batch([
    change,
    previous
      ? db
          .prepare(
            "UPDATE profiles SET revision=revision+1,auth_revision=auth_revision+1 WHERE site_id=? AND slug IN (SELECT slug FROM sites WHERE version=?)",
          )
          .bind(id, site.version)
      : db
          .prepare("INSERT INTO profiles(slug,site_id) SELECT slug,? FROM sites WHERE version=?")
          .bind(id, site.version),
    db
      .prepare(
        `INSERT INTO versions SELECT version,?,root,source,files,bytes,updated_at FROM sites WHERE version=?`,
      )
      .bind(id, site.version),
    db
      .prepare("DELETE FROM garbage WHERE version=? AND EXISTS (SELECT 1 FROM sites WHERE version=?)")
      .bind(site.version, site.version),
    ...(keys.length
      ? [
          db
            .prepare(
              "UPDATE profiles SET " +
                keys.map((key) => key + "=?").join(",") +
                " WHERE site_id=? AND slug IN (SELECT slug FROM sites WHERE version=?)",
            )
            .bind(...Object.values(fields), id, site.version),
        ]
      : []),
    ...(uploadId
      ? [
          db
            .prepare(
              "UPDATE uploads SET status='published',site_id=?,options='{}' WHERE upload_id=? AND EXISTS(SELECT 1 FROM sites WHERE version=?)",
            )
            .bind(id, uploadId, site.version),
        ]
      : []),
    ...(previous ? prune(db, id, site.version) : []),
  ]);
  return result!.meta.changes === 1;
}

export async function removeSite(db: D1Database, row: SiteRow, reason: "expired" | "admin" | "device") {
  const condition =
    reason === "expired"
      ? " AND is_pinned=0 AND expires_at<=?"
      : reason === "device"
        ? " AND is_locked=0 AND owner_id IN (SELECT id FROM devices)"
        : "";
  const params = [
    row.slug,
    row.version,
    row.site_id,
    row.revision,
    ...(reason === "expired" ? [Date.now()] : []),
  ];
  const where =
    ` WHERE slug=? AND version=? AND EXISTS(SELECT 1 FROM profiles WHERE slug=sites.slug AND site_id=? AND revision=?)` +
    condition;
  const [, removed] = await db.batch([
    db
      .prepare(
        `INSERT INTO garbage(slug,version,due_at)
      SELECT ?,version,0 FROM versions WHERE site_id=? AND EXISTS(SELECT 1 FROM sites${where})`,
      )
      .bind(row.slug, row.site_id, ...params),
    db.prepare("DELETE FROM sites" + where).bind(...params),
  ]);
  return Boolean(removed!.meta.changes);
}

// Bound each run independently of the number of files in an account.
// Expiration and version pruning only enqueue immutable prefixes.
export async function collectExpired(db: Env["DB"], storage: StorageAdapter) {
  const now = Date.now();
  const expiredSites =
    "SELECT slug FROM sites WHERE is_pinned=0 AND expires_at<=? ORDER BY expires_at,slug LIMIT 50";
  const [retired, removed] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO garbage(slug,version,due_at) SELECT p.slug,v.version,0 FROM profiles p JOIN versions v USING(site_id)
      WHERE p.slug IN (${expiredSites})`,
      )
      .bind(now),
    db.prepare(`DELETE FROM sites WHERE slug IN (${expiredSites}) RETURNING slug`).bind(now),
    ...["uploads", "device_codes", "attempts", "visits", "admin_sessions"].map((table) =>
      db
        .prepare(
          `DELETE FROM ${table} WHERE rowid IN
      (SELECT rowid FROM ${table} WHERE expires_at<=? LIMIT 200)`,
        )
        .bind(now),
    ),
    db.prepare(`INSERT OR IGNORE INTO garbage(slug,version,due_at) SELECT slug,version,0 FROM (
     SELECT p.slug,v.version,ROW_NUMBER() OVER(PARTITION BY v.site_id ORDER BY v.published_at DESC,v.rowid DESC) AS pos
     FROM versions v JOIN profiles p USING(site_id) JOIN sites s USING(slug)
     WHERE p.retain IS NULL AND s.version<>v.version) WHERE pos>=(SELECT retain FROM policies) LIMIT 100`),
    db.prepare(
      "DELETE FROM versions WHERE version IN (SELECT version FROM garbage WHERE due_at=0) AND version NOT IN (SELECT version FROM sites)",
    ),
  ]);
  const { results: stale } = await db
    .prepare(
      `SELECT slug,version FROM garbage WHERE due_at<=?
    AND NOT EXISTS(SELECT 1 FROM versions WHERE versions.version=garbage.version)
    AND NOT EXISTS(SELECT 1 FROM sites WHERE sites.version=garbage.version)
    ORDER BY due_at LIMIT 16`,
    )
    .bind(now)
    .all<Version>();
  let failed = 0,
    deleted = 0;
  for (const item of stale) {
    if (Date.now() - now > 18000) break;
    try {
      await storage.deletePrefix(directory(item));
      await db.prepare("DELETE FROM garbage WHERE version=?").bind(item.version).run();
      deleted++;
    } catch {
      failed++;
      await db
        .prepare("UPDATE garbage SET due_at=? WHERE version=?")
        .bind(now + 300000, item.version)
        .run();
    }
  }
  return {
    expired: removed!.results.length,
    queued: retired!.meta.changes,
    deleted,
    failed,
    pending: await db.prepare("SELECT count(*) AS count FROM garbage").first<number>("count"),
  };
}
