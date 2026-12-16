import { accessSchema, protection, issue } from "../auth/visitor";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { TTLS } from "../../shared/constants";
import type { Policy } from "../../shared/types";
import { authenticate } from "../auth/middleware";
import { randomId } from "../auth/crypto";
import { validSlug } from "../db/settings";
import { collectExpired, removeSite, describe, expired, prune, siteQuery, type SiteRow } from "../db/sites";
import type { AppContext, AppEnv } from "../env";
import { checkSlug, expiry, publish, type Intent } from "./deploy";

const id = z.string().min(1).max(80);
const rev = z.number().int().positive();
const target = { site_id: id, if_revision: rev };
const retention = z.number().int().min(1).max(20);
const cache = z.enum(["revalidate", "no-store", "300", "3600"]);
const limits = {
  max_files: z.number().int().min(1).max(4096),
  max_file_mb: z.number().int().min(1).max(32),
  max_expanded_mb: z.number().int().min(1).max(512),
};
const changes = z.strictObject({
  title: z.string().trim().min(1).max(120).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
  retain: retention.nullable().optional(),
  cache: cache.nullable().optional(),
  max_files: limits.max_files.nullable().optional(),
  max_file_mb: limits.max_file_mb.nullable().optional(),
  max_expanded_mb: limits.max_expanded_mb.nullable().optional(),
  max_upload_mb: z.number().int().min(1).max(32).nullable().optional(),
  ttl: z.enum(TTLS).optional(),
});
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("capabilities") }),
  z.strictObject({
    action: z.literal("sites.list"),
    limit: z.number().int().min(1).max(100).default(50),
    cursor: id.optional(),
    query: z.string().max(100).optional(),
  }),
  z.strictObject({ action: z.literal("sites.get"), slug: id.optional(), site_id: id.optional() }),
  z.strictObject({
    action: z.literal("sites.patch"),
    ...target,
    changes,
    confirm_prune: z.literal(true).optional(),
  }),
  z.strictObject({
    action: z.literal("publish.prepare"),
    slug: id.optional(),
    site_id: id.optional(),
    if_revision: rev.optional(),
    overwrite: z.literal(true).optional(),
    changes: changes.pick({ ttl: true }).extend({ access: accessSchema.optional() }).optional(),
  }),
  z.strictObject({ action: z.literal("publish.status"), upload_id: id }),
  z.strictObject({ action: z.literal("access.set"), ...target, access: accessSchema }),
  z.strictObject({ action: z.literal("access.revoke"), ...target }),
  z.strictObject({ action: z.literal("versions.preview"), site_id: id, version_id: id }),
  z.strictObject({ action: z.literal("versions.list"), site_id: id }),
  z.strictObject({
    action: z.enum(["versions.restore", "versions.delete"]),
    ...target,
    version_id: id,
    confirm: z.literal(true),
  }),
  z.strictObject({ action: z.enum(["sites.suspend", "sites.lock"]), ...target, enabled: z.boolean() }),
  z.strictObject({
    action: z.literal("sites.delete"),
    items: z
      .array(z.strictObject({ ...target, confirm_locked: z.literal(true).optional() }))
      .min(1)
      .max(10),
    confirm: z.literal(true),
  }),
  z.strictObject({ action: z.literal("cleanup.run"), confirm: z.literal(true) }),
  z.strictObject({ action: z.literal("cleanup.status") }),
  z.strictObject({ action: z.literal("settings.get") }),
  z.strictObject({
    action: z.literal("settings.patch"),
    if_revision: rev,
    changes: z.strictObject({ retain: retention, cache, ...limits }).partial(),
    confirm_prune: z.literal(true).optional(),
  }),
]);
type Command = z.infer<typeof command>;
function fail(status: 400 | 403 | 404 | 409 | 410 | 423, message: string, code?: string): never {
  throw new HTTPException(status, { message, cause: code });
}
function conflict(): never {
  return fail(409, "站点或设置已发生变化，请刷新后重试");
}
function actor(c: AppContext) {
  const p = c.var.principal;
  return p.kind === "admin" ? "admin" : "device:" + p.id;
}
async function lookup(c: AppContext, key: string, bySlug = false) {
  const row = await c.env.DB.prepare(siteQuery + (bySlug ? " WHERE slug=?" : " WHERE site_id=?"))
    .bind(key)
    .first<SiteRow>();
  const p = c.var.principal;
  if (!row || (p.kind === "device" && p.id !== row.owner_id)) fail(404, "找不到网页");
  if (expired(row)) fail(410, "网页已过期");
  return row;
}
function writable(row: SiteRow, revision: number) {
  if (row.revision !== revision) conflict();
  if (row.is_locked || row.suspended) fail(423, "网页已锁定或停用");
}
async function execute(c: AppContext, input: Command) {
  const db = c.env.DB;
  const p = c.var.principal;
  const policy = (await db
    .prepare("SELECT revision,retain,cache,max_files,max_file_mb,max_expanded_mb FROM policies")
    .first<Policy>())!;
  switch (input.action) {
    case "capabilities":
      return {
        role: p.kind,
        scan: c.var.scanner ? "required" : "disabled",
        actions: command.options
          .flatMap((o) => ("options" in o.shape.action ? o.shape.action.options : [o.shape.action.value]))
          .filter((a) => p.kind === "admin" || !/^cleanup\.|^settings\.|^sites\.(lock|suspend)$/.test(a)),
        policy,
      };
    case "cleanup.run":
    case "cleanup.status":
      if (p.kind !== "admin") fail(403, "仅管理员可操作");
      if (input.action === "cleanup.run") return collectExpired(db, c.var.storage);
      return { pending: await db.prepare("SELECT count(*) AS count FROM garbage").first<number>("count") };
    case "sites.delete": {
      const results = [];
      for (const item of input.items) {
        try {
          const row = await lookup(c, item.site_id);
          if (row.revision !== item.if_revision) conflict();
          if (p.kind === "device") writable(row, row.revision);
          if (row.is_locked && !item.confirm_locked) fail(423, "请确认删除锁定网页");
          if (!(await removeSite(db, row, p.kind))) conflict();
          results.push({ site_id: item.site_id, ok: true });
        } catch (error) {
          results.push({
            site_id: item.site_id,
            ok: false,
            status: error instanceof HTTPException ? error.status : 500,
            error: error instanceof HTTPException ? error.message : "请重新核对网页状态",
          });
        }
      }
      return { items: results };
    }
    case "settings.get":
    case "settings.patch": {
      if (p.kind !== "admin") fail(403, "仅管理员可操作");
      if (input.action === "settings.get") return policy;
      if (!Object.keys(input.changes).length) fail(400, "请指定要修改的策略");
      const next = { ...policy, ...input.changes };
      if (next.retain < policy.retain && !input.confirm_prune) fail(409, "降低上限需要确认清理历史版本");
      const result = await db
        .prepare(
          "UPDATE policies SET revision=revision+1, retain=?, cache=?, max_files=?, max_file_mb=?,max_expanded_mb=? WHERE revision=?",
        )
        .bind(
          next.retain,
          next.cache,
          next.max_files,
          next.max_file_mb,
          next.max_expanded_mb,
          input.if_revision,
        )
        .run();
      if (!result.meta.changes) conflict();
      return { ...next, revision: next.revision + 1 };
    }
    case "sites.list": {
      const owner = p.kind === "admin" ? null : p.id;
      const rows = await db
        .prepare(
          siteQuery +
            ` WHERE (?1 IS NULL OR owner_id=?1) AND (is_pinned=1 OR expires_at IS NULL OR expires_at>?2)
    AND slug>?3 AND instr(lower(slug||' '||coalesce(title,'')),lower(?4))>0 ORDER BY slug LIMIT ?5`,
        )
        .bind(owner, Date.now(), input.cursor ?? "", input.query ?? "", input.limit + 1)
        .all<SiteRow>();
      const items = rows.results.slice(0, input.limit).map((row) => describe(c, row));
      return { items, next_cursor: rows.results.length > input.limit ? items.at(-1)?.slug : null };
    }
    case "sites.get":
      if (Boolean(input.site_id) === Boolean(input.slug)) fail(400, "请选择一个查询条件");
      return describe(c, await lookup(c, input.site_id ?? input.slug!, !!input.slug));
    case "publish.prepare": {
      let slug = input.slug;
      let existing: SiteRow | null = null;
      if (input.overwrite) {
        if (slug || !input.site_id || !input.if_revision) fail(400, "请指定已确认的网页及修订号");
        const row = await lookup(c, input.site_id);
        writable(row, input.if_revision);
        slug = row.slug;
        existing = row;
      } else {
        if (input.site_id || input.if_revision) fail(400, "更新需明确确认覆盖");
        if (!slug)
          do {
            slug = randomId(6);
          } while (!validSlug(slug, c.var.settings));
        checkSlug(c, slug);
        if (await db.prepare("SELECT 1 FROM sites WHERE slug=?").bind(slug).first())
          fail(409, "网址已使用，请确认更新或选择新网址", "SITE_EXISTS");
      }
      const access = input.changes?.access ? await protection(c, existing, input.changes.access) : undefined;
      const upload_id = crypto.randomUUID();
      const expires_at = Date.now() + 600000;
      await db
        .prepare("INSERT INTO uploads VALUES(?,?,?,?,?,?,?,'prepared',?)")
        .bind(
          upload_id,
          actor(c),
          slug,
          input.site_id ?? null,
          input.if_revision ?? null,
          policy.revision,
          JSON.stringify({ ttl: input.changes?.ttl, fields: access?.fields }),
          expires_at,
        )
        .run();
      return { upload_id, slug, expires_at, generated_password: access?.generated_password };
    }
    case "publish.status": {
      const item = await db
        .prepare("SELECT status,site_id,expires_at FROM uploads WHERE upload_id=? AND actor=?")
        .bind(input.upload_id, actor(c))
        .first<{ status: string; site_id: string | null; expires_at: number }>();
      if (!item) fail(404, "没有这次上传");
      if (item.status === "published") {
        const site = await lookup(c, item.site_id!);
        return { status: item.status, site: describe(c, site), current: site.version === input.upload_id };
      }
      return { status: item.expires_at <= Date.now() ? "expired" : item.status };
    }
  }
  const row = await lookup(c, input.site_id);
  const key = row.site_id;
  if (input.action === "versions.preview") {
    if (row.suspended) fail(423, "已停用");
    if (
      !(await db
        .prepare("SELECT 1 FROM versions WHERE site_id=? AND version=?")
        .bind(key, input.version_id)
        .first())
    )
      fail(404, "版本不存在");
    const grant = await issue(c, row, input.version_id, actor(c), true);
    return { history: grant.ticket, endpoint: "/visitor/" + row.slug };
  }
  if (input.action === "versions.list") {
    return (
      await db
        .prepare(
          "SELECT version,published_at,source,files,bytes FROM versions WHERE site_id=? ORDER BY published_at DESC,rowid DESC",
        )
        .bind(key)
        .all()
    ).results;
  }
  if (input.if_revision !== row.revision) conflict();
  const guard = `site_id=? AND revision=? AND (? IS NULL OR EXISTS(SELECT 1 FROM devices WHERE id=?)) AND EXISTS
   (SELECT 1 FROM sites WHERE slug=profiles.slug AND (expires_at IS NULL OR expires_at>?))`;
  const device = p.kind === "admin" ? null : p.id;
  const params = [key, row.revision, device, device, Date.now()];
  const bump = db
    .prepare(
      "UPDATE profiles SET revision=revision+1" +
        (input.action === "versions.restore" ? ",auth_revision=auth_revision+1" : "") +
        " WHERE " +
        guard,
    )
    .bind(...params);
  if (input.action === "access.set" || input.action === "access.revoke") {
    if (input.action === "access.set" || p.kind === "device") writable(row, input.if_revision);
    const change =
      input.action === "access.set"
        ? await protection(c, row, input.access)
        : {
            fields: { password_hash: row.password_hash, admin_protected: row.admin_protected },
            generated_password: undefined,
          };
    const result = await db
      .prepare(
        `UPDATE profiles SET password_hash=?,admin_protected=?,auth_revision=auth_revision+1,revision=revision+1 WHERE ${guard}`,
      )
      .bind(change.fields.password_hash, change.fields.admin_protected, ...params)
      .run();
    if (!result.meta.changes) conflict();
    return { site: describe(c, await lookup(c, key)), generated_password: change.generated_password };
  }
  if (input.action === "sites.lock" || input.action === "sites.suspend") {
    if (p.kind !== "admin") fail(403, "仅管理员可操作");
    if (input.action === "sites.lock") {
      const [result] = await db.batch([
        db
          .prepare(`UPDATE sites SET is_locked=? WHERE slug IN (SELECT slug FROM profiles WHERE ${guard})`)
          .bind(+input.enabled, ...params),
        bump,
      ]);
      if (!result!.meta.changes) conflict();
    } else if (
      !(
        await db
          .prepare(
            `UPDATE profiles SET suspended=?,revision=revision+1,auth_revision=auth_revision+1 WHERE ${guard}`,
          )
          .bind(+input.enabled, ...params)
          .run()
      ).meta.changes
    )
      conflict();
  } else {
    writable(row, input.if_revision);
    if (input.action === "sites.patch") {
      const { ttl, ...patch } = input.changes;
      if (!Object.keys(input.changes).length) fail(400, "请选择要修改的设置");
      const next = { ...row, ...patch };
      for (const key of ["max_files", "max_file_mb", "max_expanded_mb", "max_upload_mb"] as const) {
        const upper = key === "max_upload_mb" ? c.var.settings.max_upload_mb : policy[key];
        if (patch[key] != null && patch[key] > upper && patch[key] !== row[key])
          fail(400, "站点上限不能高于系统上限");
      }
      if ((next.retain ?? policy.retain) < (row.retain ?? policy.retain) && !input.confirm_prune)
        fail(409, "请确认清理旧版本");
      const items = [];
      if (ttl)
        items.push(
          db
            .prepare(
              `UPDATE sites SET is_pinned=?,expires_at=? WHERE slug IN (SELECT slug FROM profiles WHERE ${guard})`,
            )
            .bind(+(ttl === "never"), expiry(ttl, Date.now()), ...params),
        );
      const index = items.length;
      items.push(
        db
          .prepare(
            `UPDATE profiles SET revision=revision+1,title=?,note=?,retain=?,cache=?,max_files=?,max_file_mb=?,max_expanded_mb=?,max_upload_mb=? WHERE ${guard}`,
          )
          .bind(
            next.title,
            next.note,
            next.retain,
            next.cache,
            next.max_files,
            next.max_file_mb,
            next.max_expanded_mb,
            next.max_upload_mb,
            ...params,
          ),
        ...prune(db, key),
      );
      if (!(await db.batch(items))[index]!.meta.changes) conflict();
    } else if ("version_id" in input) {
      if (input.version_id === row.version) fail(409, "不能删除或恢复当前版本", "CURRENT_VERSION");
      const version = await db
        .prepare("SELECT * FROM versions WHERE site_id=? AND version=?")
        .bind(key, input.version_id)
        .first<import("../db/sites").Content>();
      if (!version) fail(404, "版本不存在");
      const changes =
        input.action === "versions.restore"
          ? [
              db
                .prepare(
                  `UPDATE sites SET version=?,root=?,files=?,bytes=?,source=?,updated_at=? WHERE slug IN (SELECT slug FROM profiles WHERE ${guard})
       AND EXISTS(SELECT 1 FROM versions WHERE version=? AND site_id=?)`,
                )
                .bind(
                  version.version,
                  version.root,
                  version.files,
                  version.bytes,
                  version.source,
                  Date.now(),
                  ...params,
                  version.version,
                  key,
                ),
            ]
          : [
              db
                .prepare(
                  `INSERT INTO garbage(slug,version,due_at) SELECT slug,?,0 FROM profiles WHERE ${guard} AND EXISTS(SELECT 1 FROM versions WHERE version=? AND site_id=?)`,
                )
                .bind(version.version, ...params, version.version, key),
              db
                .prepare(
                  "DELETE FROM versions WHERE version=? AND site_id=? AND EXISTS(SELECT 1 FROM garbage WHERE version=?)",
                )
                .bind(version.version, key, version.version),
            ];
      const [result] = await db.batch([...changes, bump]);
      if (!result!.meta.changes) conflict();
    }
  }
  return describe(c, await lookup(c, key));
}

export const commands = new Hono<AppEnv>().post(
  "/_deploy",
  authenticate(),
  async (c, next) => {
    if (c.req.header("Content-Type")?.split(";")[0] === "application/octet-stream") return next();
    return bodyLimit({ maxSize: 8192 })(c, next);
  },
  async (c) => {
    const uploadId = c.req.header("X-Upload-Id");
    if (uploadId) {
      if (c.req.header("Content-Type") !== "application/octet-stream") fail(400, "请上传二进制文件");
      const intent = await c.env.DB.prepare(
        `UPDATE uploads SET status='uploading',expires_at=? WHERE upload_id=? AND actor=? AND status='prepared' AND expires_at>? RETURNING *`,
      )
        .bind(Date.now() + 3600000, uploadId, actor(c), Date.now())
        .first<Intent>();
      if (!intent) fail(409, "上传编号已使用或过期", "UPLOAD_CONSUMED");
      try {
        const options = JSON.parse(intent.options);
        const site = await publish(c, intent.slug, options.ttl, intent, options.fields);
        return c.json({ contract: 1, action: "publish.upload", data: { status: "published", site } });
      } catch (error) {
        await c.env.DB.prepare(
          "UPDATE uploads SET status='rejected', options='{}' WHERE upload_id=? AND status IN ('uploading','scanning')",
        )
          .bind(uploadId)
          .run();
        throw error;
      }
    }
    if (c.req.header("Content-Type")?.split(";")[0] !== "application/json") fail(400, "需要 JSON 命令");
    const input = command.safeParse(await c.req.json().catch(() => null));
    if (!input.success) fail(400, "命令或参数无效");
    return c.json({ contract: 1, action: input.data.action, data: await execute(c, input.data) });
  },
);
