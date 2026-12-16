import type { D1Database } from "@cloudflare/workers-types";
import { z } from "zod";
import { HTTPException } from "hono/http-exception";
import { LABEL, MAX_ZIP_MB, RESERVED, SLUG, TTLS } from "../../shared/constants";
import type { Settings } from "../../shared/types";
import type { AppContext } from "../env";
import { bootstrap } from "./schema";

export const domain = z
  .string()
  .max(189)
  .refine(
    (s) =>
      s === "localhost" ||
      (s.includes(".") &&
        !s.endsWith(".localhost") &&
        s.split(".").every((part) => LABEL.test(part)) &&
        /[a-z]/.test(s.split(".").at(-1)!)),
  );

export const settingsSchema = z.strictObject({
  base_domain: domain,
  admin_subdomain: z.string().regex(LABEL),
  preview_prefix: z.string().regex(/^(?:[a-z0-9][a-z0-9-]{0,14})?$/),
  default_ttl: z.enum(TTLS),
  max_upload_mb: z.number().int().min(1).max(MAX_ZIP_MB),
});

export async function loadSettings(db: D1Database): Promise<Settings> {
  const read = () =>
    db
      .prepare("SELECT key, value FROM settings JOIN policies ON policies.id=1")
      .all<{ key: string; value: string }>();
  const rows = await read().catch(async (error) => {
    if (!/no such table: (settings|policies)/.test(String(error))) throw error;
    await bootstrap(db);
    return read();
  });
  const raw = Object.fromEntries(rows.results.map((row) => [row.key, row.value]));
  const parsed = settingsSchema.parse({
    ...raw,
    base_domain: raw.base_domain || "localhost",
    max_upload_mb: Number(raw.max_upload_mb),
  });
  return { ...parsed, base_domain: raw.base_domain ?? "" };
}

export async function updateSettings(db: D1Database, values: Settings) {
  await db.batch([
    db.prepare("UPDATE policies SET revision=revision+1"),
    ...Object.entries(values).map(([key, value]) =>
      db
        .prepare("UPDATE settings SET value = ?, updated_at = ? WHERE key = ?")
        .bind(String(value), Date.now(), key),
    ),
  ]);
}

// Only authenticated administrators on the host selected by the gateway can
// initialize an empty domain. A public request must never bind a fresh instance.
export async function initializeDomain(c: AppContext) {
  const { url, settings } = c.var;
  if (settings.base_domain || url.hostname === "localhost") return;
  const base = url.hostname.slice(settings.admin_subdomain.length + 1);
  const result = await c.env.DB.prepare(
    "UPDATE settings SET value=?,updated_at=? WHERE key='base_domain' AND value=''",
  )
    .bind(base, Date.now())
    .run();
  if (!result.meta.changes && (await loadSettings(c.env.DB)).base_domain !== base)
    throw new HTTPException(409, { message: "管理域名已变更，请重新登录" });
  c.set("settings", { ...settings, base_domain: base });
}

export function adminHost(s: Settings) {
  return s.base_domain === "localhost" ? "localhost" : `${s.admin_subdomain}.${s.base_domain}`;
}
export function validSlug(slug: string, s: Settings) {
  return (
    SLUG.test(slug) &&
    !/^ohv-[a-f0-9]{32}$/.test(slug) &&
    !RESERVED.has(slug) &&
    slug !== s.admin_subdomain &&
    s.preview_prefix + slug !== s.admin_subdomain
  );
}
export function previewUrl(slug: string, s: Settings, url: URL) {
  if (url.hostname === "localhost") return `${url.protocol}//${slug}.${url.host}`;
  return `https://${s.preview_prefix}${slug}.${s.base_domain}`;
}
