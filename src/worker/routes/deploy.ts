import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { TTL_SECONDS, TTLS } from "../../shared/constants";
import type { Ttl } from "../../shared/types";
import { unpack } from "../archive/sniff";
import { randomId } from "../auth/crypto";
import { authenticate } from "../auth/middleware";
import { validSlug } from "../db/settings";
import { commit, describe, directory, findSite, purge, removeSite, type SiteRow } from "../db/sites";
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
  if (existing.is_locked && !(deleting && principal.kind === "admin"))
    throw new HTTPException(423, { message: "此站点已锁定，请先在管理台解锁" });
}
export function expiry(ttl: Ttl, now: number) {
  return ttl === "never" ? null : now + TTL_SECONDS[ttl] * 1000;
}

export async function publish(c: AppContext, requested?: string, requestedTtl?: string) {
  const db = c.env.DB;
  const { storage, principal, settings } = c.var;
  let slug = requested ?? "";
  let existing: SiteRow | null = null;
  if (requested !== undefined) {
    checkSlug(c, slug);
    existing = await findSite(db, slug);
    if (existing) authorize(c, existing);
  } else {
    do {
      slug = randomId(6);
    } while (!validSlug(slug, settings) || (await findSite(db, slug)));
  }
  const ttl = requestedTtl ?? (existing?.is_pinned ? "never" : settings.default_ttl);
  if (!TTLS.includes(ttl as Ttl))
    throw new HTTPException(400, { message: "有效期可选 1h、24h、7d、30d 或 never" });
  const stage = { slug, version: crypto.randomUUID() };
  await db
    .prepare("INSERT INTO garbage(slug, version, due_at) VALUES(?,?,?)")
    .bind(slug, stage.version, Date.now() + 3600000)
    .run();

  let files;
  try {
    files = await unpack(c.req.raw, storage, directory(stage), settings.max_upload_mb);
  } catch (error) {
    c.executionCtx.waitUntil(purge(db, storage, stage));
    throw error;
  }
  const now = Date.now();
  const row: SiteRow = {
    ...stage,
    ...files,
    owner_id: existing ? existing.owner_id : principal.kind === "device" ? principal.id : null,
    source: principal.kind === "device" ? principal.name : "管理员",
    created_at: existing?.created_at ?? now,
    updated_at: now,
    expires_at: expiry(ttl as Ttl, now),
    is_pinned: Number(ttl === "never"),
    is_locked: 0,
  };
  // A lost response from D1 may mean the commit succeeded. Only delete on a definite rejection.
  if (!(await commit(db, row, existing))) {
    c.executionCtx.waitUntil(purge(db, storage, stage));
    throw new HTTPException(409, { message: "站点状态在上传期间发生变化，请刷新后重试" });
  }
  if (existing) c.executionCtx.waitUntil(purge(db, storage, existing));
  return describe(c, row);
}

export async function destroy(c: AppContext, slug: string) {
  checkSlug(c, slug);
  const row = await findSite(c.env.DB, slug);
  if (!row) throw new HTTPException(404, { message: "站点不存在" });
  authorize(c, row, true);
  if (!(await removeSite(c.env.DB, c.var.storage, row, c.var.principal.kind)))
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
