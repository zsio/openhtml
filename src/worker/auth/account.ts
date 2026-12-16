import type { AppContext } from "../env";
import { equal, passwordHash, sha256 } from "./crypto";
import { startSession } from "./middleware";
import { initializeDomain } from "../db/settings";

type Account = {
  username: string | null;
  password_hash: string | null;
  revision: number;
  setup_hash: string | null;
  setup_expires_at: number | null;
};

const account = (c: AppContext) =>
  c.env.DB.prepare("SELECT * FROM administrator WHERE id=1").first<Account>();

export async function state(c: AppContext) {
  const row = await account(c);
  if (row?.username) return c.json({ state: "ready" as const });
  const active = row?.setup_hash && (row.setup_expires_at ?? 0) > Date.now();
  return c.json({ state: active ? ("setup" as const) : ("locked" as const) });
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
export async function signIn(c: AppContext, input: Credentials, code?: string) {
  if (await limited(c, "admin")) return c.json({ error: "尝试次数过多，请稍后重试" }, 429);
  const row = await account(c);
  if (!row) return c.json({ error: "请先完成数据库迁移" }, 409);
  let revision = row.revision;
  if (code !== undefined) {
    const hash = await sha256(code);
    if (row.username || row.setup_hash !== hash || (row.setup_expires_at ?? 0) <= Date.now())
      return c.json({ error: "初始化码无效、已过期或已使用" }, 403);
    const password = await passwordHash(input.password);
    const changed = await c.env.DB.prepare(
      `UPDATE administrator SET username=?, password_hash=?, revision=revision+1, setup_hash=NULL, setup_expires_at=NULL
       WHERE id=1 AND username IS NULL AND setup_hash=? AND setup_expires_at>? RETURNING revision`,
    )
      .bind(input.username, password, hash, Date.now())
      .first<number>("revision");
    if (!changed) return c.json({ error: "初始化码失效，请刷新页面" }, 409);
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
