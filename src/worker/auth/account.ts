import type { AppContext } from "../env";
import { equal, passwordHash, sha256 } from "./crypto";
import { startSession } from "./middleware";
import { bootstrap } from "../db/schema";
import { initializeDomain } from "../db/settings";

type Account = {
  username: string | null;
  password_hash: string | null;
  revision: number;
};

async function account(c: AppContext) {
  const db = c.env.DB;
  const read = () =>
    db.prepare("SELECT username, password_hash, revision FROM administrator WHERE id=1").first<Account>();
  try {
    return await read();
  } catch (error) {
    // Older local Vite databases already have settings and skip the fresh-DB bootstrap.
    if (c.var.url.hostname !== "localhost" || !String(error).includes("no such table: administrator"))
      throw error;
    await bootstrap(db);
    return read();
  }
}

async function canInitialize(c: AppContext) {
  const restriction = import.meta.env.OPENHTML_SETUP_IP_HASH;
  if (!restriction) return true;
  const address = c.req.header("CF-Connecting-IP");
  return !!address && (await sha256(address)) === restriction;
}

export async function state(c: AppContext) {
  const row = await account(c);
  if (!row) return c.json({ error: "请先完成数据库迁移" }, 409);
  if (row.username !== null) return c.json({ state: "ready" as const });
  if (!(await canInitialize(c))) return c.json({ state: "restricted" as const });
  return c.json({ state: "setup" as const });
}

export async function limited(c: AppContext, scope: string) {
  const now = Date.now();
  const bucket = scope + ":" + (await sha256(c.req.header("CF-Connecting-IP") ?? "local"));
  const count = await c.env.DB.prepare(
    `INSERT INTO attempts(bucket,failures,expires_at) VALUES(?,1,?)
     ON CONFLICT(bucket) DO UPDATE SET
     failures=CASE WHEN expires_at<=?3 THEN 1 ELSE failures+1 END,
     expires_at=CASE WHEN expires_at<=?3 THEN excluded.expires_at ELSE expires_at END RETURNING failures`,
  )
    .bind(bucket, now + 60000, now)
    .first<number>("failures");
  return !count || count > 10;
}

type Credentials = { username: string; password: string };
export async function signIn(c: AppContext, input: Credentials, mode: "setup" | "login" = "login") {
  if (await limited(c, "admin")) return c.json({ error: "尝试次数过多，请稍后重试" }, 429);
  const row = await account(c);
  if (!row) return c.json({ error: "请先完成数据库迁移" }, 409);
  let revision = row.revision;
  if (mode === "setup") {
    if (row.username !== null) return c.json({ error: "管理员已创建，请直接登录" }, 409);
    if (!(await canInitialize(c))) return c.json({ error: "请在部署时使用的网络中创建管理员账号" }, 403);
    const password = await passwordHash(input.password);
    // The original 0003 schema requires the legacy setup fields to be cleared on claim.
    const changed = await c.env.DB.prepare(
      `UPDATE administrator SET username=?, password_hash=?, revision=revision+1, setup_hash=NULL, setup_expires_at=NULL
       WHERE id=1 AND username IS NULL RETURNING revision`,
    )
      .bind(input.username, password)
      .first<number>("revision");
    if (!changed) return c.json({ error: "管理员已创建，请直接登录" }, 409);
    revision = changed;
  } else {
    const digest = row.password_hash;
    if (
      !digest ||
      !(await equal(await passwordHash(input.password, digest.split(".")[0]), digest)) ||
      input.username !== row.username
    )
      return c.json({ error: "账号或密码不正确" }, 401);
  }
  await initializeDomain(c);
  if (!(await startSession(c, revision))) return c.json({ error: "请重新登录" }, 409);
  return c.json({ ok: true });
}

export async function changePassword(c: AppContext, current: string, password: string) {
  if (await limited(c, "password")) return c.json({ error: "尝试次数过多，请稍后重试" }, 429);
  const row = await account(c);
  if (
    !row?.password_hash ||
    !(await equal(await passwordHash(current, row.password_hash.split(".")[0]), row.password_hash))
  )
    return c.json({ error: "当前密码不正确" }, 400);
  const db = c.env.DB;
  const [updated] = await db.batch([
    db
      .prepare("UPDATE administrator SET password_hash=?,revision=revision+1 WHERE id=1 AND revision=?")
      .bind(await passwordHash(password), row.revision),
    db.prepare("DELETE FROM admin_sessions WHERE revision<>(SELECT revision FROM administrator WHERE id=1)"),
  ]);
  if (!updated?.meta.changes) return c.json({ error: "请重新登录" }, 409);
  return c.json({ ok: true });
}
