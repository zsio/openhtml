import { createMiddleware } from "hono/factory";
import { getCookie, setCookie } from "hono/cookie";
import type { AppContext, AppEnv, Principal } from "../env";
import { initializeDomain } from "../db/settings";
import { randomHex, SESSION_SECONDS, sha256 } from "./crypto";

function local(url: URL) {
  return url.protocol === "http:" && url.hostname === "localhost";
}
function sessionName(url: URL) {
  return local(url) ? "openhtml_session" : "__Host-openhtml_session";
}
export async function startSession(c: AppContext, revision: number) {
  const token = randomHex();
  const result = await c.env.DB.prepare(
    "INSERT INTO admin_sessions SELECT ?, ?, revision, ? FROM administrator WHERE id=1 AND revision=? AND username IS NOT NULL",
  )
    .bind(await sha256(token), c.var.url.origin, Date.now() + SESSION_SECONDS * 1000, revision)
    .run();
  if (!result.meta.changes) return false;
  setSession(c, token);
  return true;
}
export async function endSession(c: AppContext) {
  const token = getCookie(c, sessionName(c.var.url));
  if (token)
    await c.env.DB.prepare("DELETE FROM admin_sessions WHERE token_hash=?")
      .bind(await sha256(token))
      .run();
  setSession(c, "");
}
function setSession(c: AppContext, value: string) {
  const url = c.var.url;
  setCookie(c, sessionName(url), value, {
    secure: !local(url),
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    maxAge: value ? SESSION_SECONDS : 0,
  });
}

function credential(header: string) {
  const [type, data] = header.split(/\s+/);
  if (!data) return;
  if (type?.toLowerCase() === "bearer") return data;
  if (type?.toLowerCase() === "basic") {
    try {
      const pair = atob(data);
      const colon = pair.indexOf(":");
      if (colon >= 0) return pair.slice(colon + 1) || pair.slice(0, colon);
    } catch {
      return;
    }
  }
}
async function identify(c: AppContext): Promise<Principal | undefined> {
  const auth = c.req.header("Authorization");
  const url = c.var.url;
  if (auth) {
    const token = credential(auth);
    if (!token) return;
    const device = await c.env.DB.prepare(
      "UPDATE devices SET last_used_at = ? WHERE token_hash = ? RETURNING id, name",
    )
      .bind(Date.now(), await sha256(token))
      .first<{ id: string; name: string }>();
    if (device) return { kind: "device", ...device };
    return;
  }
  const cookie = getCookie(c, sessionName(url));
  if (!cookie || !/^[a-f0-9]{64}$/.test(cookie)) return;
  const session = await c.env.DB.prepare(
    "SELECT 1 FROM admin_sessions s JOIN administrator a ON a.id=1 AND a.revision=s.revision WHERE s.token_hash=? AND s.origin=? AND s.expires_at>? AND a.username IS NOT NULL",
  )
    .bind(await sha256(cookie), url.origin, Date.now())
    .first();
  if (!session) return;
  if (!["GET", "HEAD"].includes(c.req.method) && c.req.header("Origin") !== url.origin) return;
  return { kind: "admin" };
}

export const authenticate = (adminOnly = false) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const principal = await identify(c);
    if (!principal) {
      if (c.req.path === "/_deploy" && c.req.method === "POST")
        return c.json({ contract: 1, code: "AUTH_REQUIRED", error: "请先登录或配对设备" }, 401);
      if (adminOnly) return c.json({ error: "请先登录管理台" }, 401);
      return c.text(
        `401 Unauthorized — OpenHTML
Check pairing with: test -f "$HOME/.config/openhtml/curlrc"
Never read, print or overwrite that file. If present, verify device authentication and the intended origin before uploading:
curl -q -K "$HOME/.config/openhtml/curlrc" -H 'Content-Type: application/json' --data '{"action":"capabilities"}'
Keep revoked or unrelated configurations intact and use a separate HOME for a new device.
If missing or revoked, ask the user for their OpenHTML admin domain and pair on that trusted host. Share only the /activate address and temporary code:
curl -qfsS ${c.var.url.origin}/auth/setup | sh
`,
        401,
      );
    }
    if (adminOnly && principal.kind !== "admin") return c.json({ error: "此操作需要管理员权限" }, 403);
    if (!c.var.settings.base_domain && c.var.url.hostname !== "localhost") {
      if (principal.kind !== "admin") return c.text("请先在管理台登录以初始化根域名", 409);
      await initializeDomain(c);
    }
    c.set("principal", principal);
    await next();
  });
