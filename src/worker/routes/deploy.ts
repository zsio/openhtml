import { inspect } from "../archive/scanner";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { MIB, TTL_SECONDS, TTLS } from "../../shared/constants";
import type { Ttl } from "../../shared/types";
import { unpack } from "../archive/sniff";
import { randomId } from "../auth/crypto";
import { authenticate } from "../auth/middleware";
import { validSlug } from "../db/settings";
import {
  expired,
  commit,
  describe,
  directory,
  findSite,
  purge,
  removeSite,
  type Live,
  type SiteRow,
} from "../db/sites";
import type { AppContext, AppEnv } from "../env";

export function checkSlug(c: AppContext, slug: string) {
  if (!validSlug(slug, c.var.settings))
    throw new HTTPException(400, {
      message: "子域名须为 2–48 位小写字母、数字或连字符，首尾不能是连字符，不能使用保留名称",
    });
}
function authorize(c: AppContext, existing: SiteRow, deleting = false) {
  const principal = c.var.principal;
  if (principal.kind === "device" && principal.id !== existing.owner_id)
    throw new HTTPException(403, { message: "仅创建该站点的设备或管理员有权限" });
  if (existing.suspended && principal.kind === "device")
    throw new HTTPException(423, { message: "站点已停用" });
  if (existing.is_locked && !(deleting && principal.kind === "admin"))
    throw new HTTPException(423, { message: "此站点已锁定，请先在管理台解锁" });
}
export function expiry(ttl: Ttl, now: number) {
  return ttl === "never" ? null : now + TTL_SECONDS[ttl] * 1000;
}

export interface Intent {
  upload_id: string;
  site_id: string | null;
  revision: number | null;
  policy_revision: number;
  slug: string;
  options: string;
}
export async function publish(
  c: AppContext,
  requested?: string,
  requestedTtl?: string,
  intent?: Intent,
  fields?: Record<string, string | number | null>,
) {
  const db = c.env.DB;
  const { storage, principal, settings } = c.var;
  if (
    ["X-Password", "X-Auth", "X-Generate-Password", "X-Overwrite", "X-Expected-Version"].some(
      (name) => c.req.header(name) !== undefined,
    ) ||
    ["password", "access", "auth", "overwrite"].some((name) => c.req.query(name) !== undefined)
  ) {
    throw new HTTPException(400, { message: "访问权限和更新必须使用 publish.prepare" });
  }
  let slug = requested ?? "";
  let existing: SiteRow | null = null;
  if (requested !== undefined) {
    checkSlug(c, slug);
    existing = await findSite(db, slug);
    if (existing) {
      authorize(c, existing);
      if (existing.suspended) throw new HTTPException(423, { message: "站点已停用" });
      if (expired(existing)) throw new HTTPException(410, { message: "站点已过期" });
      if (!intent?.site_id)
        throw new HTTPException(409, {
          cause: "SITE_EXISTS",
          message: "该网址已使用。请先确认更新目标，或选择新网址",
        });
    }
    if (intent?.site_id && (intent.site_id !== existing?.site_id || intent.revision !== existing.revision))
      throw new HTTPException(409, { message: "站点已变更，需重新确认" });
  } else {
    do {
      slug = randomId(6);
    } while (!validSlug(slug, settings) || (await findSite(db, slug)));
  }
  const ttl = requestedTtl ?? (existing?.is_pinned ? "never" : settings.default_ttl);
  if (!TTLS.includes(ttl as Ttl))
    throw new HTTPException(400, { message: "有效期可选 1h、24h、7d、30d 或 never" });
  const policy = await db.prepare("SELECT * FROM policies").first<import("../../shared/types").Policy>();
  if (!policy || (intent && intent.policy_revision !== policy.revision))
    throw new HTTPException(409, { message: "系统策略已更新" });
  const stage = { slug, version: intent?.upload_id ?? crypto.randomUUID() };
  await db
    .prepare("INSERT INTO garbage(slug, version, due_at) VALUES(?,?,?)")
    .bind(slug, stage.version, Date.now() + 3600000)
    .run();

  let files;
  try {
    const paths = new Set<string>();
    files = await unpack(
      c.req.raw,
      storage,
      directory(stage),
      settings.max_upload_mb,
      {
        upload: Math.min(settings.max_upload_mb, existing?.max_upload_mb ?? Infinity) * MIB,
        file: Math.min(policy.max_file_mb, existing?.max_file_mb ?? Infinity) * MIB,
        files: Math.min(policy.max_files, existing?.max_files ?? Infinity),
        expanded: Math.min(policy.max_expanded_mb, existing?.max_expanded_mb ?? Infinity) * MIB,
      },
      paths,
    );
    if (c.var.scanner) {
      if (intent)
        await db
          .prepare("UPDATE uploads SET status='scanning' WHERE upload_id=?")
          .bind(intent.upload_id)
          .run();
      await inspect(c.var.scanner, storage, stage.version, directory(stage), paths);
    }
  } catch (error) {
    c.executionCtx.waitUntil(purge(db, storage, stage));
    throw error;
  }
  if (!existing && files.detectedTitle) fields = { ...fields, title: files.detectedTitle };
  const now = Date.now();
  const row: Live = {
    ...stage,
    ...files,
    owner_id: existing ? existing.owner_id : principal.kind === "device" ? principal.id : null,
    source: principal.kind === "device" ? principal.name : "管理员",
    created_at: existing?.created_at ?? now,
    updated_at: now,
    expires_at: existing && !requestedTtl ? existing.expires_at : expiry(ttl as Ttl, now),
    is_pinned: existing && !requestedTtl ? existing.is_pinned : Number(ttl === "never"),
    is_locked: 0,
  };
  // A lost response from D1 may mean the commit succeeded. Only delete on a definite rejection.
  if (
    !(await commit(
      db,
      row,
      existing,
      principal.kind === "device" ? principal.id : null,
      policy.revision,
      intent?.upload_id,
      fields,
    ))
  ) {
    c.executionCtx.waitUntil(purge(db, storage, stage));
    throw new HTTPException(409, { message: "站点状态在上传期间发生变化，请刷新后重试" });
  }
  const saved = await findSite(db, slug);
  if (!saved || saved.version !== row.version)
    throw new HTTPException(409, { message: "发布后站点已变更，请刷新" });
  return describe(c, saved);
}

export async function destroy(c: AppContext, slug: string) {
  checkSlug(c, slug);
  const row = await findSite(c.env.DB, slug);
  if (!row) throw new HTTPException(404, { message: "站点不存在" });
  authorize(c, row, true);
  if (!(await removeSite(c.env.DB, row, c.var.principal.kind)))
    throw new HTTPException(409, { message: "站点状态已更新，请重试" });
}

function jsonRequested(c: AppContext) {
  return c.req.header("Accept")?.includes("application/json");
}
async function put(c: AppContext) {
  const site = await publish(
    c,
    c.req.param("slug") ?? c.req.header("X-Slug"),
    c.req.header("X-TTL") ?? c.req.query("ttl"),
  );
  return jsonRequested(c) ? c.json(site) : c.text(site.url + "\n");
}
async function del(c: AppContext) {
  await destroy(c, c.req.param("slug") ?? c.req.header("X-Slug") ?? "");
  return jsonRequested(c) ? c.json({ ok: true }) : c.text("Deleted\n");
}
export const gateway = new Hono<AppEnv>()
  .put("/_deploy", authenticate(), put)
  .delete("/_deploy", authenticate(), del)
  .put("/", authenticate(), put)
  .put("/:slug", authenticate(), put)
  .delete("/:slug", authenticate(), del);
