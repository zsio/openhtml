import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { validator } from "hono/validator";
import { z } from "zod";
import { state, signIn, limited, changePassword } from "../auth/account";
import { CODE } from "../../shared/constants";
import type { Device, PairRequest, Settings } from "../../shared/types";
import { randomHex, randomId, sha256 } from "../auth/crypto";
import { authenticate, endSession } from "../auth/middleware";
import { adminHost, settingsSchema, updateSettings, validSlug } from "../db/settings";
import { describe, expired, findSite, siteQuery, type SiteRow } from "../db/sites";
import type { AppEnv } from "../env";
import { checkSlug, destroy, expiry, publish } from "./deploy";

function json<T>(schema: z.ZodType<T, T>) {
  return validator("json", (value: T) => {
    const result = schema.safeParse(value);
    if (!result.success) throw new HTTPException(400, { message: "请检查输入格式或取值范围" });
    return result.data;
  });
}

const small = bodyLimit({ maxSize: 8192 });
const admin = authenticate(true);
const missingCode = "配对码无效或已过期，请在终端重新发起配对";

const username = z.string().trim().min(1).max(64);
const password = z.string().min(12).max(128);
const deviceName = z.string().trim().min(1).max(80);
export const api = new Hono<AppEnv>()
  .get("/auth/state", (c) => state(c))
  .post(
    "/auth/setup",
    small,
    json(z.strictObject({ username, password, code: z.string().trim().min(1).max(128) })),
    (c) => {
      const input = c.req.valid("json");
      return signIn(c, input, input.code);
    },
  )
  .post("/auth/login", small, json(z.strictObject({ username, password: z.string().min(1).max(128) })), (c) =>
    signIn(c, c.req.valid("json")),
  )
  .post(
    "/auth/password",
    admin,
    small,
    json(z.strictObject({ current: z.string().min(1).max(128), password })),
    (c) => {
      const input = c.req.valid("json");
      return changePassword(c, input.current, input.password);
    },
  )
  .post("/auth/logout", admin, async (c) => {
    await endSession(c);
    return c.json({ ok: true });
  })
  .get("/auth/session", admin, (c) => c.json({ ok: true }))
  .post("/auth/device/start", small, async (c) => {
    if (await limited(c, "pair")) return c.json({ error: "请求过多，请稍后重试" }, 429);
    const data = await c.req.parseBody();
    const fields = z
      .object({
        name: z.string().trim().min(1).max(80),
        system: z.string().trim().max(100).default(""),
      })
      .safeParse(data);
    if (!fields.success) return c.json({ error: "请提供设备名称" }, 400);
    const code = (randomId(4) + "-" + randomId(4)).toUpperCase();
    const secret = randomHex();
    const now = Date.now();
    const expiresAt = now + 600000;
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM device_codes WHERE expires_at<=?").bind(now),
      c.env.DB.prepare(
        "INSERT INTO device_codes(code,poll_hash,name,system,created_at,expires_at) VALUES(?,?,?,?,?,?)",
      ).bind(code, await sha256(secret), fields.data.name, fields.data.system, now, expiresAt),
    ]);
    return c.json({ code, secret, expires_at: expiresAt });
  })
  .post("/auth/device/poll", small, async (c) => {
    const { secret } = await c.req.parseBody();
    if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return c.text(missingCode, 400);
    const hash = await sha256(secret);
    const db = c.env.DB;
    const request = await db
      .prepare("SELECT approved_at FROM device_codes WHERE poll_hash=? AND expires_at>?")
      .bind(hash, Date.now())
      .first<{ approved_at: number | null }>();
    if (!request) return c.text(missingCode, 410);
    if (!request.approved_at) return c.text("pending", 202);
    const token = "oh_dev_" + randomHex();
    const now = Date.now();
    // A single D1 transaction consumes the secret exactly once, even under concurrent polls.
    const [issued] = await db.batch([
      db
        .prepare(
          `INSERT INTO devices(id,name,system,token_hash,token_prefix,created_at)
        SELECT ?,name,system,?,?,? FROM device_codes WHERE poll_hash=? AND approved_at IS NOT NULL AND expires_at>?`,
        )
        .bind(crypto.randomUUID(), await sha256(token), token.slice(0, 13) + "…", now, hash, now),
      db.prepare("DELETE FROM device_codes WHERE poll_hash=?").bind(hash),
    ]);
    return issued!.meta.changes ? c.text(token) : c.text(missingCode, 410);
  })
  .get("/auth/device/:code", admin, async (c) => {
    const code = c.req.param("code");
    const info =
      CODE.test(code) &&
      (await c.env.DB.prepare(
        "SELECT code,name,system,created_at,expires_at,approved_at FROM device_codes WHERE code=? AND expires_at>?",
      )
        .bind(code, Date.now())
        .first<PairRequest>());
    if (!info) return c.json({ error: missingCode }, 410);
    return c.json(info);
  })
  .post("/auth/device/:code/approve", admin, async (c) => {
    const now = Date.now();
    const result = await c.env.DB.prepare(
      "UPDATE device_codes SET approved_at=? WHERE code=? AND approved_at IS NULL AND expires_at>?",
    )
      .bind(now, c.req.param("code"), now)
      .run();
    if (!result.meta.changes) return c.json({ error: missingCode }, 410);
    return c.json({ ok: true });
  })
  .post("/auth/device/:code/reject", admin, async (c) => {
    const result = await c.env.DB.prepare(
      "DELETE FROM device_codes WHERE code=? AND approved_at IS NULL AND expires_at>?",
    )
      .bind(c.req.param("code"), Date.now())
      .run();
    if (!result.meta.changes) return c.json({ error: missingCode }, 410);
    return c.json({ ok: true });
  })
  .post("/devices", admin, small, json(z.strictObject({ name: deviceName })), async (c) => {
    const token = "oh_dev_" + randomHex();
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      "INSERT INTO devices(id,name,system,token_hash,token_prefix,created_at) VALUES(?,?,?,?,?,?)",
    )
      .bind(
        id,
        c.req.valid("json").name,
        "API Key",
        await sha256(token),
        token.slice(0, 13) + "…",
        Date.now(),
      )
      .run();
    return c.json({ id, token });
  })
  .patch("/devices/:id", admin, small, json(z.strictObject({ name: deviceName })), async (c) => {
    const result = await c.env.DB.prepare("UPDATE devices SET name=? WHERE id=?")
      .bind(c.req.valid("json").name, c.req.param("id"))
      .run();
    if (!result.meta.changes) return c.json({ error: "设备不存在" }, 404);
    return c.json({ ok: true });
  })
  .get("/devices", admin, async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id,name,system,token_prefix,created_at,last_used_at FROM devices ORDER BY created_at DESC",
    ).all<Device>();
    return c.json(results);
  })
  .delete("/devices/:id", admin, async (c) => {
    const result = await c.env.DB.prepare("DELETE FROM devices WHERE id=?").bind(c.req.param("id")).run();
    if (!result.meta.changes) return c.json({ error: "设备不存在" }, 404);
    return c.json({ ok: true });
  })
  .get("/settings", admin, (c) =>
    c.json({ ...c.var.settings, base_domain: c.var.settings.base_domain || "localhost" }),
  )
  .put("/settings", admin, small, json<Settings>(settingsSchema), async (c) => {
    const next = c.req.valid("json");
    if (next.base_domain === "localhost" && c.var.url.hostname !== "localhost")
      return c.json({ error: "生产环境不能切换到 localhost" }, 400);
    const { results } = await c.env.DB.prepare("SELECT slug FROM sites").all<{ slug: string }>();
    if (
      results.some(({ slug }) => !validSlug(slug, next)) ||
      next.admin_subdomain.startsWith(next.preview_prefix + "ohv-")
    )
      return c.json({ error: "管理域名与现有站点冲突" }, 409);
    await updateSettings(c.env.DB, next);
    return c.json({ host: adminHost(next) });
  })
  .get("/sites", admin, async (c) => {
    const { results } = await c.env.DB.prepare(
      siteQuery + " WHERE is_pinned=1 OR expires_at IS NULL OR expires_at>? ORDER BY updated_at DESC",
    )
      .bind(Date.now())
      .all<SiteRow>();
    return c.json(results.map((row) => describe(c, row)));
  })
  .put(
    "/sites",
    admin,
    validator("query", (query: { slug?: string; ttl?: string }) => query),
    async (c) => {
      const { slug, ttl } = c.req.valid("query");
      return c.json(await publish(c, slug ?? c.req.header("X-Slug"), ttl ?? c.req.header("X-TTL")));
    },
  )
  .patch(
    "/sites/:slug",
    admin,
    small,
    json(z.union([z.strictObject({ is_locked: z.boolean() }), z.strictObject({ is_pinned: z.boolean() })])),
    async (c) => {
      const slug = c.req.param("slug");
      checkSlug(c, slug);
      const data = c.req.valid("json");
      const db = c.env.DB;
      const ttl = c.var.settings.default_ttl;
      const current = await findSite(db, slug);
      if (!current) return c.json({ error: "站点不存在" }, 404);
      if (expired(current)) return c.json({ error: "网页已过期" }, 410);
      if ("is_pinned" in data && (current.is_locked || current.suspended))
        return c.json({ error: "站点已锁定或停用" }, 423);
      const where =
        " WHERE slug=? AND EXISTS(SELECT 1 FROM profiles WHERE slug=sites.slug AND site_id=? AND revision=?)";
      const args = [slug, current.site_id, current.revision];
      const [result] = await db.batch([
        "is_locked" in data
          ? db.prepare("UPDATE sites SET is_locked=?" + where).bind(Number(data.is_locked), ...args)
          : db
              .prepare("UPDATE sites SET is_pinned=?,expires_at=?" + where)
              .bind(
                Number(data.is_pinned),
                data.is_pinned ? null : expiry(ttl === "never" ? "7d" : ttl, Date.now()),
                ...args,
              ),
        db
          .prepare("UPDATE profiles SET revision=revision+1 WHERE site_id=? AND revision=?")
          .bind(current.site_id, current.revision),
      ]);
      const row = await findSite(db, slug);
      if (!result?.meta.changes || !row || row.site_id !== current.site_id)
        return c.json({ error: "网页已变更，请刷新" }, 409);
      return c.json(describe(c, row));
    },
  )
  .delete("/sites/:slug", admin, async (c) => {
    await destroy(c, c.req.param("slug"));
    return c.json({ ok: true });
  });

export type Api = typeof api;
